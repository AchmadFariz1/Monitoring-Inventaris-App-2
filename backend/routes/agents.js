'use strict';

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const authSession = require('../middleware/authSession');
const authApiKey = require('../middleware/authApiKey');
const { detectAnomalies } = require('../services/anomaly');
const { setCapabilities, getCapabilities } = require('../services/agentCapabilities');
const { ingestFrame } = require('../services/frameIngest');
const { waitForCommands } = require('../services/remoteControl');
const { broadcast } = require('./stream');

const router = express.Router();

function serializeDetails(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try { return JSON.stringify(JSON.parse(raw)); } catch { return null; }
  }
  if (typeof raw === 'object') {
    try { return JSON.stringify(raw); } catch { return null; }
  }
  return null;
}

function parseDetails(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * POST /api/agent/register
 * Generate a new API key for an agent (requires logged-in session).
 */
router.post('/api/agent/register', authSession, (req, res) => {
  const label = (req.body && req.body.label) || 'Agent Key';
  const apiKey = uuidv4();

  db.run(
    'INSERT INTO api_keys (key_value, label, user_id, is_active) VALUES (?, ?, ?, 1)',
    [apiKey, label, req.user.id]
  );

  res.json({ success: true, apiKey, label });
});

/**
 * POST /api/heartbeat
 * Receive inventory + telemetry heartbeat from an agent.
 * Protected by x-api-key header (authApiKey).
 */
router.post('/api/heartbeat', authApiKey, async (req, res) => {
  try {
    const body = req.body || {};
    const inventory = body.inventory || {};
    const telemetry = body.telemetry || {};
    const hostname = inventory.hostname || body.hostname;
    const detailsJson = serializeDetails(inventory.details || body.details);
    const ip = req.ip || req.connection.remoteAddress || req.socket.remoteAddress || 'unknown';
    const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('::ffff:127.');
    const resolvedIp = inventory.ip_address || (isLocal ? null : ip);

    if (!hostname) {
      return res.status(400).json({
        success: false,
        message: 'Hostname is required in inventory or payload.',
      });
    }

    const now = Math.floor(Date.now() / 1000);
    const groupName = body.groupName || inventory.group_name || 'LAB-404';

    // Ensure target group exists
    let group = db.get('SELECT id, name FROM groups WHERE name = ?', [groupName]);
    if (!group) {
      const grpRes = db.run(
        'INSERT INTO groups (name, rights, user_id) VALUES (?, ?, ?)',
        [groupName, 'Partial Rights', req.apiKey.user_id]
      );
      group = { id: grpRes.lastInsertRowid, name: groupName };
    }

    // Look up existing node by hostname
    let node = db.get('SELECT * FROM nodes WHERE hostname = ?', [hostname]);
    const isNewNode = !node;

    if (isNewNode) {
      const insertRes = db.run(
        `INSERT INTO nodes
          (group_id, hostname, os_name, os_platform, architecture,
           cpu_model, cpu_cores, cpu_clock, total_ram, total_disk,
           ip_address, mac_address, details, api_key_id, last_seen, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online')`,
        [
          group.id,
          hostname,
          inventory.os_name || null,
          inventory.os_platform || null,
          inventory.architecture || null,
          inventory.cpu_model || null,
          inventory.cpu_cores || null,
          inventory.cpu_clock || null,
          inventory.total_ram || null,
          inventory.total_disk || null,
          resolvedIp,
          inventory.mac_address || null,
          detailsJson,
          req.apiKey.id,
          now,
        ]
      );
      node = db.get('SELECT * FROM nodes WHERE id = ?', [insertRes.lastInsertRowid]);

      if (!isLocal) {
        console.log(`[LAN-REGISTER] New node auto-registered: hostname=${hostname} ip=${ip} nodeId=${node.id} group=${groupName}`);
      }

      db.run(
        'INSERT INTO events (event_type, node_id, group_id, user_id, description, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          'powered_on',
          node.id,
          group.id,
          req.apiKey.user_id,
          `Device Powered On: ${hostname} bergabung ke grup ${group.name}`,
          now,
        ]
      );
    } else {
      const wasOffline = node.status === 'offline' || !node.last_seen || (now - node.last_seen) >= 60;

      db.run(
        `UPDATE nodes SET
          os_name = COALESCE(?, os_name),
          os_platform = COALESCE(?, os_platform),
          architecture = COALESCE(?, architecture),
          cpu_model = COALESCE(?, cpu_model),
          cpu_cores = COALESCE(?, cpu_cores),
          cpu_clock = COALESCE(?, cpu_clock),
          total_ram = COALESCE(?, total_ram),
          total_disk = COALESCE(?, total_disk),
          ip_address = COALESCE(?, ip_address),
          mac_address = COALESCE(?, mac_address),
          details = COALESCE(?, details),
          api_key_id = ?,
          last_seen = ?,
          status = 'online'
         WHERE id = ?`,
        [
          inventory.os_name || null,
          inventory.os_platform || null,
          inventory.architecture || null,
          inventory.cpu_model || null,
          inventory.cpu_cores || null,
          inventory.cpu_clock || null,
          inventory.total_ram || null,
          inventory.total_disk || null,
          resolvedIp,
          inventory.mac_address || null,
          detailsJson,
          req.apiKey.id,
          now,
          node.id,
        ]
      );

      if (!isLocal) {
        console.log(`[LAN-HEARTBEAT] Node ${hostname} (ip=${ip}) nodeId=${node.id} status=online`);
      }

      if (wasOffline) {
        db.run(
          'INSERT INTO events (event_type, node_id, group_id, user_id, description, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [
            'powered_on',
            node.id,
            node.group_id,
            req.apiKey.user_id,
            `Device Powered On: ${hostname} kembali online`,
            now,
          ]
        );
      }

      node = db.get('SELECT * FROM nodes WHERE id = ?', [node.id]);
    }

    // Capability flags are overwritten on every heartbeat. Nodes that do not
    // report capabilities (e.g. lab simulator) therefore stay non-remote.
    const capabilities = setCapabilities(node.id, body.capabilities || {});

    // Store telemetry
    const cpuPct = telemetry.cpu_percent ?? null;
    const ramPct = telemetry.ram_percent ?? null;
    const diskPct = telemetry.disk_percent ?? null;
    const batteryPct = telemetry.battery_percent ?? null;
    const uptime = telemetry.uptime ?? null;

    db.run(
      `INSERT INTO telemetry (node_id, cpu_percent, ram_percent, disk_percent, battery_percent, uptime, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [node.id, cpuPct, ramPct, diskPct, batteryPct, uptime, now]
    );

    // Anomaly detection
    await detectAnomalies(node.id, {
      cpu_percent: cpuPct,
      ram_percent: ramPct,
      disk_percent: diskPct,
      battery_percent: batteryPct,
      uptime,
    }, req.apiKey.user_id, node);

    const nodeGroup = db.get('SELECT name FROM groups WHERE id = ?', [node.group_id]);

    // Broadcast real-time update to dashboard SSE clients
    broadcast('node_update', {
      ...node,
      details: parseDetails(node.details),
      group_name: nodeGroup ? nodeGroup.name : groupName,
      status: 'online',
      cpu_percent: cpuPct,
      ram_percent: ramPct,
      disk_percent: diskPct,
      battery_percent: batteryPct,
      uptime,
      recorded_at: now,
      media_enabled: capabilities.mediaEnabled,
      remote_control_enabled: capabilities.remoteControlEnabled,
    });

    res.json({
      success: true,
      nodeId: node.id,
      status: 'online',
      capabilities: {
        mediaEnabled: capabilities.mediaEnabled,
        remoteControlEnabled: capabilities.remoteControlEnabled,
      },
    });
  } catch (err) {
    console.error('[Heartbeat] Error:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

/**
 * GET /api/agents/remote-commands?nodeId=..&wait=20000
 * Long-poll next queued mouse/keyboard commands for a real agent node.
 */
router.get('/api/agents/remote-commands', authApiKey, async (req, res) => {
  const nodeId = Number.parseInt(req.query.nodeId || req.query.node_id, 10);
  if (!Number.isInteger(nodeId) || nodeId <= 0) {
    return res.status(400).json({ success: false, message: 'Query nodeId wajib berupa angka positif.' });
  }
  const node = db.get('SELECT id FROM nodes WHERE id = ?', [nodeId]);
  if (!node) {
    return res.status(404).json({ success: false, message: 'Node not found' });
  }

  const caps = getCapabilities(node.id);
  if (!caps || !caps.remoteControlEnabled) {
    return res.json({
      success: true,
      commands: [],
      remoteControlEnabled: false,
      retryAfterMs: 5000,
    });
  }

  const requestedWait = Number.parseInt(req.query.wait, 10);
  const waitMs = Number.isFinite(requestedWait) ? requestedWait : 20000;
  const waiter = waitForCommands(node.id, waitMs);
  const onClose = () => waiter.cancel();
  res.on('close', onClose);

  try {
    const commands = await waiter.promise;
    if (res.writableEnded || req.destroyed) return;
    res.json({ success: true, commands, remoteControlEnabled: true });
  } catch (err) {
    if (!res.writableEnded) {
      res.status(500).json({ success: false, message: 'Gagal mengambil antrean remote.' });
    }
  } finally {
    res.removeListener('close', onClose);
  }
});

/**
 * POST /api/agents/:id/frame
 * API-key alias for agents that send screen/camera frames to their node.
 */
router.post('/api/agents/:id/frame', authApiKey, (req, res) => {
  const node = db.get('SELECT id, hostname FROM nodes WHERE id = ?', [req.params.id]);
  if (!node) {
    return res.status(404).json({ success: false, message: 'Node not found' });
  }
  const body = req.body || {};
  const media = body.media || body;
  const caps = getCapabilities(node.id);
  const result = ingestFrame(node, media, 'agent', {
    remoteControlEnabled: !!(caps && caps.remoteControlEnabled),
  });
  if (!result.ok) {
    return res.status(result.status).json({ success: false, message: result.message });
  }
  res.json({ success: true, message: 'Frame tersimpan.', type: result.type });
});

module.exports = router;
