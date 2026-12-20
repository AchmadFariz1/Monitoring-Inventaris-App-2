// backend/routes/events.js
'use strict';

const express = require('express');
const db = require('../db');
const authSession = require('../middleware/authSession');

const router = express.Router();

// ---------------------------------------------------------------------------
// GET /api/events?limit=50&type=all&nodeId=23
// Query log events with optional type and per-device (nodeId) filters.
// Used by the device "Log" history modal on the dashboard.
// Implements Requirements 11.1, 11.2, 11.3
// ---------------------------------------------------------------------------
router.get('/api/events', authSession, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 1000);
  const type = req.query.type || 'all';
  const nodeId = parseInt(req.query.nodeId || req.query.node_id, 10);

  let sql = `
    SELECT e.id, e.event_type, e.description, e.created_at,
           n.hostname AS node_hostname, n.ip_address AS node_ip,
           g.name AS group_name, u.username
    FROM events e
    LEFT JOIN nodes n ON e.node_id = n.id
    LEFT JOIN groups g ON e.group_id = g.id
    LEFT JOIN users u ON e.user_id = u.id
    WHERE 1=1
  `;
  const params = [];

  if (type !== 'all') {
    sql += ' AND e.event_type = ?';
    params.push(type);
  }

  if (Number.isInteger(nodeId) && nodeId > 0) {
    sql += ' AND e.node_id = ?';
    params.push(nodeId);
  }

  sql += ' ORDER BY e.created_at DESC LIMIT ?';
  params.push(limit);

  const events = db.all(sql, params);
  res.json({ success: true, events });
});

// ---------------------------------------------------------------------------
// GET /api/events/export?format=csv|json&limit=500
// Stream CSV or JSON export of event log.
// Implements Requirements 11.4, 11.5
// ---------------------------------------------------------------------------
router.get('/api/events/export', authSession, (req, res) => {
  const format = req.query.format === 'csv' ? 'csv' : 'json';
  const limit = Math.min(parseInt(req.query.limit) || 500, 5000);

  const events = db.all(
    `SELECT e.id, e.event_type, e.description, e.created_at,
            n.hostname AS node_hostname, g.name AS group_name, u.username
     FROM events e
     LEFT JOIN nodes n ON e.node_id = n.id
     LEFT JOIN groups g ON e.group_id = g.id
     LEFT JOIN users u ON e.user_id = u.id
     ORDER BY e.created_at DESC
     LIMIT ?`,
    [limit]
  );

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="events-export.csv"');

    const header = 'id,event_type,description,created_at,node_hostname,group_name,username\n';
    const rows = events.map(e => {
      const ts = new Date(e.created_at * 1000).toISOString();
      const desc = (e.description || '').replace(/"/g, '""');
      return `${e.id},"${e.event_type}","${desc}","${ts}","${e.node_hostname || ''}","${e.group_name || ''}","${e.username || ''}"`;
    }).join('\n');

    return res.send(header + rows);
  }

  // JSON export
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="events-export.json"');
  res.json({
    exported_at: new Date().toISOString(),
    count: events.length,
    events,
  });
});

module.exports = router;
