// backend/routes/devices.js
'use strict';

/**
 * CRUD routes for devices (nodes) and groups.
 *
 * All endpoints require a valid session (authSession middleware).
 *
 * Implements Requirements: 4.5, 8.4, 11.7
 */

const express = require('express');
const net = require('net');
const db = require('../db');
const authSession = require('../middleware/authSession');
const authApiKey = require('../middleware/authApiKey');
const requireRole = require('../middleware/requireRole');
const meshService = require('../services/meshcentralService');
const { getFrame } = require('../services/mediaCache');
const { ingestFrame } = require('../services/frameIngest');
const { getCapabilities, decorate } = require('../services/agentCapabilities');
const { enqueueCommand } = require('../services/remoteControl');

const router = express.Router();

/** Seconds of silence before a node is considered offline. */
const OFFLINE_THRESHOLD_SECONDS = 90;

/** Current Unix epoch in seconds. */
const now = () => Math.floor(Date.now() / 1000);

/**
 * Derive live online/offline status from the node's last_seen timestamp.
 * @param {object} node
 * @returns {'online'|'offline'}
 */
function liveStatus(node) {
  if (node.source === 'meshcentral' && (node.mesh_status === 'online' || node.mesh_status === 'offline')) {
    return node.mesh_status;
  }
  return node.last_seen && (now() - node.last_seen) < OFFLINE_THRESHOLD_SECONDS
    ? 'online'
    : 'offline';
}
function parseDetails(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}
function meshAgentErrorPayload(message) {
  return { ok: false, success: false, reachable: false, error: message, message: message };
}
function requireSameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) return res.status(403).json({ success: false, message: 'Origin request tidak valid.' });
  try {
    if (new URL(origin).host !== req.get('host')) throw new Error('Origin mismatch');
  } catch (error) {
    return res.status(403).json({ success: false, message: 'Origin request tidak valid.' });
  }
  next();
}


function isSimulatedLabNode(node) {
  if (!node) return false;
  if (String(node.group_name || '').trim().toUpperCase() !== 'LAB-404') return false;
  var hostname = String(node.hostname || '').trim().toLowerCase();
  return /^404-(0[1-9]|1[0-9]|20)$/.test(hostname) || hostname === 'lab-04-ms-7d45';
}
function buildRdpContent(ip, port) {
  const safeIp = String(ip || '').replace(/[\r\n]/g, '');
  const safePort = Number(port) || 3389;
  return [
    'screen mode id:i:2',
    'use multimon:i:0',
    'desktopwidth:i:1280',
    'desktopheight:i:720',
    'session bpp:i:32',
    'winposstr:s:0,1,0,0,1024,768',
    'compression:i:1',
    'keyboardhook:i:2',
    'audiocapturemode:i:0',
    'videoplaybackmode:i:1',
    'connection type:i:7',
    'networkautodetect:i:1',
    'bandwidthautodetect:i:1',
    'displayconnectionbar:i:1',
    'autoreconnection enabled:i:1',
    'authentication level:i:2',
    'prompt for credentials:i:1',
    'negotiate security layer:i:1',
    'remoteapplicationmode:i:0',
    'alternate shell:s:',
    'shell working directory:s:',
    'disable wallpaper:i:0',
    'disable full window drag:i:0',
    'allow desktop composition:i:1',
    'allow font smoothing:i:1',
    'disable menu anims:i:0',
    'full address:s:' + safeIp + ':' + safePort,
    'promptcredentialonce:i:0',
    ''
  ].join('\r\n');
}
function probeTcpPort(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch (e) {}
      resolve(Object.assign({ elapsedMs: Date.now() - started }, result));
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ open: true }));
    socket.once('timeout', () => finish({ open: false, reason: 'timeout' }));
    socket.once('error', (err) => finish({ open: false, reason: err && err.code ? err.code : 'error' }));
    try { socket.connect(port, host); } catch (err) { finish({ open: false, reason: 'connect_error' }); }
  });
}
const REMOTE_ACTIONS = new Set(['mouse_move', 'mouse_down', 'mouse_up', 'scroll', 'key']);

function normalizedCoord(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n));
}

function buildRemoteCommand(body) {
  const input = body && typeof body === 'object' ? body : {};
  const action = String(input.action || '');
  if (!REMOTE_ACTIONS.has(action)) {
    return { error: 'Action remote tidak didukung.' };
  }
  const command = { action };
  if (action === 'key') {
    const key = input.key == null ? '' : String(input.key).slice(0, 48);
    const code = input.code == null ? '' : String(input.code).slice(0, 48);
    if (!key && !code) return { error: 'Field key wajib diisi.' };
    command.key = key;
    command.code = code;
    command.ctrl = input.ctrl === true;
    command.alt = input.alt === true;
    command.shift = input.shift === true;
    command.meta = input.meta === true;
    return { command };
  }

  const x = normalizedCoord(input.x);
  const y = normalizedCoord(input.y);
  if (x == null || y == null) return { error: 'Koordinat x dan y tidak valid.' };
  command.x = x;
  command.y = y;

  if (action === 'mouse_down' || action === 'mouse_up') {
    const button = String(input.button || 'left').toLowerCase();
    command.button = button === 'right' || button === 'middle' ? button : 'left';
  } else if (action === 'scroll') {
    const delta = Number(input.delta);
    if (!Number.isFinite(delta)) return { error: 'Field delta scroll tidak valid.' };
    command.delta = Math.max(-2400, Math.min(2400, Math.round(delta)));
  }
  return { command };
}


// ---------------------------------------------------------------------------
// GET /api/devices
// Return all nodes with real-time online/offline status.
// ---------------------------------------------------------------------------
router.get('/api/devices', authSession, (req, res) => {
  const nodes = db.all(
    `SELECT n.*, g.name AS group_name
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     ORDER BY g.name, n.hostname`,
    []
  );

  const enriched = nodes.map(node => decorate({
    ...node,
    details: parseDetails(node.details),
    status: liveStatus(node),
  }));

  res.json({ success: true, nodes: enriched });
});

// ---------------------------------------------------------------------------
// GET /api/devices/mesh-sync
// Pull devices from MeshCentral Server, sync to DB, and broadcast SSE updates.
// ---------------------------------------------------------------------------
router.get('/api/devices/mesh-sync', authSession, requireRole('admin'), async (req, res) => {
  if (!meshService.isSyncConfigured()) {
    return res.status(503).json({ success: false, message: 'MeshCentral belum dikonfigurasi. Periksa backend/.env.' });
  }
  try {
    const summary = await meshService.syncDevicesToDb(req.user.id);
    res.json({ success: true, summary });
  } catch (err) {
    const rawDetail = (err && err.message) ? String(err.message) : 'koneksi gagal';
    const detail = rawDetail.slice(0, 300);
    res.status(502).json({
      success: false,
      message: 'Sinkronisasi MeshCentral gagal: ' + detail,
    });
  }
});

// ---------------------------------------------------------------------------
// GET /api/devices/:id/desktop
// Check real MeshCentral / MeshAgent reachability and return session URL.
// ---------------------------------------------------------------------------
router.get('/api/devices/:id/desktop', authSession, async (req, res) => {
  try {
    const node = db.get(
      `SELECT n.*, g.rights AS group_rights, g.name AS group_name
       FROM nodes n
       LEFT JOIN groups g ON n.group_id = g.id
       WHERE n.id = ?`,
      [req.params.id]
    );
    if (!node) {
      return res.status(404).json(meshAgentErrorPayload('Node not found'));
    }

    if (!node.mesh_node_id) {
      return res.status(502).json(meshAgentErrorPayload('Perangkat belum terdaftar di server MeshCentral. Jalankan MeshSync terlebih dahulu.'));
    }

    const mcUrl = (process.env.MESHCENTRAL_URL || '').trim();
    if (!mcUrl) {
      return res.status(502).json(meshAgentErrorPayload('MeshAgent unreachable: MESHCENTRAL_URL belum diatur di backend/.env.'));
    }

    let parsed;
    try {
      parsed = new URL(mcUrl);
    } catch (err) {
      return res.status(502).json(meshAgentErrorPayload('MeshAgent unreachable: format MESHCENTRAL_URL tidak valid.'));
    }

    const port = parsed.port ? parseInt(parsed.port, 10) : (parsed.protocol === 'https:' ? 443 : 80);
    const probe = await probeTcpPort(parsed.hostname, port, 2500);
    if (!probe.open) {
      return res.status(502).json(meshAgentErrorPayload(`MeshAgent unreachable: ${parsed.hostname}:${port} tidak terjangkau. Pastikan MeshCentral Server dan agent aktif.`));
    }

    const result = await meshService.executeRemoteAction(node, 'desktop');
    return res.json({
      success: true,
      reachable: true,
      sessionUrl: result.sessionUrl,
      message: result.message || 'Connected to MeshAgent remote desktop.',
    });
  } catch (err) {
    return res.status(502).json(meshAgentErrorPayload('MeshAgent unreachable: ' + ((err && err.message) || 'gagal membuat sesi desktop.')));
  }
});

// ---------------------------------------------------------------------------
// POST /api/devices/:id/remote-action
// Execute a MeshCentral remote action (terminal, desktop, files, power_wake).
// Restricted by group RBAC rights.
// ---------------------------------------------------------------------------
router.post('/api/devices/:id/remote-action', authSession, requireRole('admin'), requireSameOrigin, async (req, res) => {
  const node = db.get(
    `SELECT n.*, g.rights AS group_rights, g.name AS group_name
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     WHERE n.id = ?`,
    [req.params.id]
  );

  if (!node) {
    return res.status(404).json({ success: false, message: 'Node not found' });
  }

  const rights = String(node.group_rights || '').toLowerCase();
  if (rights.includes('read only') || rights === 'none') {
    return res.status(403).json({
      success: false,
      message: 'Akses ditolak: Anda tidak memiliki izin remote action pada grup ini.',
    });
  }

  const { action } = req.body || {};
  if (!action) {
    return res.status(400).json({ success: false, message: 'Field action wajib diisi.' });
  }

  try {
    const result = await meshService.executeRemoteAction(node, action);
    db.run(
      'INSERT INTO events (event_type, node_id, group_id, user_id, description, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        'meshcentral_remote_session',
        node.id,
        node.group_id,
        req.user.id,
        `Remote Action (${action}) pada ${node.hostname} oleh ${req.user.username}`,
        now(),
      ]
    );
    res.json({ success: true, result });
  } catch (err) {
    res.status(502).json({
      success: false,
      message: err.message || 'Gagal menjalankan remote action MeshCentral.',
    });
  }
});

// ---------------------------------------------------------------------------
// POST /api/devices/:id/media
// Receive a live screen/camera snapshot (data:image/jpeg;base64,...) from an
// agent (x-api-key) or an authenticated browser client (session).
// Stores the frame in-memory and broadcasts a media_frame SSE event.
// ---------------------------------------------------------------------------
router.post('/api/devices/:id/media', async (req, res) => {
  // Accept either a valid session or a valid API key
  const hasSession = req.session && req.session.userId;
  const hasApiKey  = req.headers['x-api-key'];
  if (!hasSession && !hasApiKey) {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
  // If API key provided, validate it
  if (hasApiKey && !req.apiKey) {
    const { get } = require('../db');
    const keyRecord = get('SELECT * FROM api_keys WHERE key_value = ? AND is_active = 1', [req.headers['x-api-key']]);
    if (!keyRecord) {
      return res.status(401).json({ success: false, message: 'Invalid or inactive API key.' });
    }
    req.apiKey = keyRecord;
  }

  const node = db.get(
    `SELECT n.id, n.hostname
     FROM nodes n
     WHERE n.id = ?`,
    [req.params.id]
  );
  if (!node) {
    return res.status(404).json({ success: false, message: 'Node not found' });
  }

  const caps = getCapabilities(node.id);
  const result = ingestFrame(node, (req.body || {}).media, req.apiKey ? 'agent' : 'browser', {
    remoteControlEnabled: !!(caps && caps.remoteControlEnabled),
  });
  if (!result.ok) {
    return res.status(result.status).json({ success: false, message: result.message });
  }

  res.json({ success: true, message: 'Frame tersimpan.', type: result.type });
});

// ---------------------------------------------------------------------------
// GET /api/devices/:id/media
// Return the latest cached frame for a device (screen or camera).
// ---------------------------------------------------------------------------
router.get('/api/devices/:id/media', authSession, (req, res) => {
  const node = db.get('SELECT id FROM nodes WHERE id = ?', [req.params.id]);
  if (!node) {
    return res.status(404).json({ success: false, message: 'Node not found' });
  }
  const caps = getCapabilities(node.id);
  const remoteControlEnabled = !!(caps && caps.remoteControlEnabled);
  const frame = getFrame(node.id);
  if (!frame) {
    return res.json({
      success: true,
      frame: null,
      media_enabled: !!(caps && caps.mediaEnabled),
      remote_control_enabled: remoteControlEnabled,
    });
  }
  const publicFrame = {
    ...frame,
    updatedAt: Math.floor(frame.updatedAt / 1000),
  };
  res.json({
    success: true,
    frame: publicFrame,
    media_enabled: !!(caps && caps.mediaEnabled),
    remote_control_enabled: remoteControlEnabled,
  });
});

// ---------------------------------------------------------------------------
// POST /api/devices/:id/remote-input
// Enqueue one browser mouse/keyboard input for a real agent node.
// Requires an admin session, same-origin request, and remote capability.
// ---------------------------------------------------------------------------
router.post('/api/devices/:id/remote-input', authSession, requireRole('admin'), requireSameOrigin, (req, res) => {
  const node = db.get(
    `SELECT n.*, g.rights AS group_rights, g.name AS group_name
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     WHERE n.id = ?`,
    [req.params.id]
  );
  if (!node) {
    return res.status(404).json({ success: false, message: 'Node not found' });
  }

  const rights = String(node.group_rights || '').toLowerCase();
  if (rights.includes('read only') || rights === 'none') {
    return res.status(403).json({
      success: false,
      message: 'Akses ditolak: Anda tidak memiliki izin remote control pada grup ini.',
    });
  }

  const caps = getCapabilities(node.id);
  if (!caps || !caps.remoteControlEnabled) {
    return res.status(409).json({
      success: false,
      message: 'Remote control belum diaktifkan pada agen target.',
    });
  }
  if (liveStatus(node) !== 'online') {
    return res.status(409).json({ success: false, message: 'Perangkat target sedang offline.' });
  }

  const built = buildRemoteCommand(req.body);
  if (built.error) {
    return res.status(400).json({ success: false, message: built.error });
  }
  const queued = enqueueCommand(node.id, built.command);
  if (!queued.ok) {
    return res.status(429).json({
      success: false,
      message: 'Antrean input remote penuh. Coba lagi sebentar.',
    });
  }
  res.status(202).json({ success: true, queued: true, commandId: queued.commandId });
});


// ---------------------------------------------------------------------------
// GET /api/devices/:id
// Return node detail + last 20 telemetry records (chronological order).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// GET /api/devices/:id/rdp-check
// Check TCP 3389 reachability and return RDP metadata (no 500 for closed port).
// ---------------------------------------------------------------------------
router.get('/api/devices/:id/rdp-check', authSession, async (req, res) => {
  const node = db.get(
    `SELECT n.*, g.name AS group_name
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     WHERE n.id = ?`,
    [req.params.id]
  );
  if (!node) return res.status(404).json({ success: false, message: 'Node not found' });

  const port = 3389;
  const host = String(node.ip_address || node.hostname || '').trim();
  const simulated = isSimulatedLabNode(node);
  const isWindows = /^win/i.test(String(node.os_platform || '')) || /^windows/i.test(String(node.os_name || ''));
  const filename = (String(node.hostname || 'device').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'device') + '.rdp';

  const base = {
    success: true,
    nodeId: node.id,
    hostname: node.hostname || '',
    ip: node.ip_address || node.hostname || '',
    port,
    simulated,
    isWindows,
    filename,
  };

  if (simulated) {
    return res.json(Object.assign(base, {
      status: 'simulated',
      reachable: false,
      message: 'Node simulasi LAB-404: port RDP tidak diekspos. Gunakan Web-RDP (Mode Simulasi) untuk demo.',
    }));
  }
  if (!host) {
    return res.json(Object.assign(base, {
      status: 'unreachable',
      reachable: false,
      message: 'IP/hostname perangkat tidak tersedia.',
    }));
  }

  const probe = await probeTcpPort(host, port, 2500);
  if (probe.open) {
    return res.json(Object.assign(base, {
      status: 'open',
      reachable: true,
      elapsedMs: probe.elapsedMs,
      message: 'Port 3389 terbuka. File .rdp siap diunduh.',
    }));
  }
  return res.json(Object.assign(base, {
    status: 'closed',
    reachable: false,
    elapsedMs: probe.elapsedMs,
    reason: probe.reason || 'closed',
    message: 'Port 3389 tertutup/tidak terjangkau (mungkin beda VLAN/Wi-Fi kampus atau RDP nonaktif). Gunakan Web-RDP (Mode Simulasi) untuk demo.',
  }));
});

// ---------------------------------------------------------------------------
// GET /api/devices/:id/rdp-file
// Generate and download a dynamic .rdp file for the device.
// ---------------------------------------------------------------------------
router.get('/api/devices/:id/rdp-file', authSession, (req, res) => {
  const node = db.get(
    `SELECT n.*, g.name AS group_name
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     WHERE n.id = ?`,
    [req.params.id]
  );
  if (!node) return res.status(404).json({ success: false, message: 'Node not found' });

  const simulated = isSimulatedLabNode(node);
  if (simulated) {
    return res.status(409).json({
      success: false,
      status: 'simulated',
      message: 'Node simulasi LAB-404 tidak mendukung RDP asli. Gunakan Web-RDP (Mode Simulasi).',
    });
  }

  const host = String(node.ip_address || node.hostname || '').trim();
  if (!host) {
    return res.status(400).json({ success: false, message: 'IP/hostname perangkat tidak tersedia.' });
  }

  const port = 3389;
  const filename = (String(node.hostname || 'device').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'device') + '.rdp';
  const content = buildRdpContent(host, port);
  res.setHeader('Content-Type', 'application/x-rdp');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.send(content);
});

router.get('/api/devices/:id', authSession, (req, res) => {
  const node = db.get(
    `SELECT n.*, g.name AS group_name
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     WHERE n.id = ?`,
    [req.params.id]
  );

  if (!node) {
    return res.status(404).json({ error: 'Node not found' });
  }

  node.status = liveStatus(node);
  node.details = parseDetails(node.details);

  // Fetch last 20 records newest-first, then reverse for chronological order.
  const telemetry = db.all(
    'SELECT * FROM telemetry WHERE node_id = ? ORDER BY recorded_at DESC LIMIT 20',
    [req.params.id]
  );

  res.json({ success: true, node: decorate(node), telemetry: telemetry.reverse() });
});

// ---------------------------------------------------------------------------
// GET /api/groups
// Return all groups with their node count.
// ---------------------------------------------------------------------------
router.get('/api/groups', authSession, (req, res) => {
  const groups = db.all(
    `SELECT g.*, COUNT(n.id) AS node_count
     FROM groups g
     LEFT JOIN nodes n ON n.group_id = g.id
     GROUP BY g.id
     ORDER BY g.name`,
    []
  );

  res.json({ success: true, groups });
});

// ---------------------------------------------------------------------------
// POST /api/groups
// Create a new group and log a group_change event.
// ---------------------------------------------------------------------------
router.post('/api/groups', authSession, (req, res) => {
  const { name, rights } = req.body || {};

  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Group name is required' });
  }

  const groupName = String(name).trim();
  const groupRights = rights || 'Partial Rights';

  try {
    const result = db.run(
      'INSERT INTO groups (name, rights, user_id, created_at) VALUES (?, ?, ?, ?)',
      [groupName, groupRights, req.user.id, now()]
    );

    const newGroup = db.get(
      'SELECT * FROM groups WHERE id = ?',
      [result.lastInsertRowid]
    );

    db.run(
      `INSERT INTO events (event_type, group_id, user_id, description, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      ['group_change', result.lastInsertRowid, req.user.id, `Created new group: ${groupName}`, now()]
    );

    res.json({ success: true, group: { ...newGroup, node_count: 0 } });
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Group name already exists' });
    }
    throw err;
  }
});

module.exports = router;

