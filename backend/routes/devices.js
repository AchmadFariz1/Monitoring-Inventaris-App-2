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
const db = require('../db');
const authSession = require('../middleware/authSession');
const authApiKey = require('../middleware/authApiKey');
const requireRole = require('../middleware/requireRole');
const meshService = require('../services/meshcentralService');
const { setFrame, getFrame, clearFrame } = require('../services/mediaCache');
const { broadcast } = require('./stream');

const router = express.Router();

/** Seconds of silence before a node is considered offline. */
const OFFLINE_THRESHOLD_SECONDS = 60;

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

  const enriched = nodes.map(node => ({ ...node, status: liveStatus(node) }));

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
    res.status(502).json({
      success: false,
      message: 'Sinkronisasi MeshCentral gagal. Periksa log backend.',
    });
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

  const { media } = req.body || {};
  const dataUrl = media && media.dataUrl;
  const type = media && media.type;
  if (!dataUrl || !/^data:image\/jpeg;base64,/i.test(dataUrl)) {
    return res.status(400).json({
      success: false,
      message: 'Field dataUrl wajib berupa data:image/jpeg;base64,...',
    });
  }
  if (type !== 'screen' && type !== 'camera') {
    return res.status(400).json({
      success: false,
      message: "Field type harus 'screen' atau 'camera'.",
    });
  }

  const maxSizeBytes = 400 * 1024;
  const base64Len = dataUrl.split(',')[1].length;
  const approxBytes = Math.round((base64Len * 3) / 4);
  if (approxBytes > maxSizeBytes) {
    return res.status(413).json({
      success: false,
      message: 'Frame terlalu besar (maks 400 KB). Kompresi ulang sebelum mengirim.',
    });
  }

  setFrame(node.id, dataUrl, type, req.apiKey ? 'agent' : 'browser');

  const fullNode = db.get(
    'SELECT n.*, g.name AS group_name FROM nodes n LEFT JOIN groups g ON n.group_id = g.id WHERE n.id = ?',
    [node.id]
  );
  fullNode.status = liveStatus(fullNode);
  if (broadcast) {
    broadcast('media_frame', {
      deviceId: node.id,
      hostname: node.hostname,
      type,
      dataUrl,
      updatedAt: Math.floor(Date.now() / 1000),
    });
    broadcast('node_update', fullNode);
  }

  res.json({ success: true, message: 'Frame tersimpan.', type });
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
  const frame = getFrame(node.id);
  if (!frame) {
    return res.json({ success: true, frame: null });
  }
  res.json({ success: true, frame });
});


// ---------------------------------------------------------------------------
// GET /api/devices/:id
// Return node detail + last 20 telemetry records (chronological order).
// ---------------------------------------------------------------------------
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

  // Fetch last 20 records newest-first, then reverse for chronological order.
  const telemetry = db.all(
    'SELECT * FROM telemetry WHERE node_id = ? ORDER BY recorded_at DESC LIMIT 20',
    [req.params.id]
  );

  res.json({ success: true, node, telemetry: telemetry.reverse() });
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

