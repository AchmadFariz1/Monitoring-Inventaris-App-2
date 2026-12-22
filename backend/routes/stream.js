'use strict';

const express = require('express');
const db = require('../db');
const authSession = require('../middleware/authSession');
const { decorate } = require('../services/agentCapabilities');

const router = express.Router();

/** Active SSE client responses. */
const clients = new Set();

const OFFLINE_THRESHOLD_SECONDS = 90;

function liveStatus(node) {
  const now = Math.floor(Date.now() / 1000);
  return node.last_seen && (now - node.last_seen) < OFFLINE_THRESHOLD_SECONDS
    ? 'online'
    : 'offline';
}

/**
 * Broadcast an SSE event to all connected clients.
 * @param {string} eventName
 * @param {object} data
 */
function broadcast(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch (err) {
      clients.delete(res);
    }
  }
}

/**
 * GET /api/stream
 * Server-Sent Events endpoint for real-time dashboard updates.
 */
router.get('/api/stream', authSession, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  clients.add(res);

  // Send initial snapshot of all nodes + latest telemetry
  const nodes = db.all(
    `SELECT n.*, g.name AS group_name,
            t.cpu_percent, t.ram_percent, t.disk_percent, t.battery_percent, t.uptime, t.recorded_at
     FROM nodes n
     LEFT JOIN groups g ON n.group_id = g.id
     LEFT JOIN telemetry t ON t.id = (
       SELECT id FROM telemetry WHERE node_id = n.id ORDER BY recorded_at DESC, id DESC LIMIT 1
     )
     ORDER BY g.name, n.hostname`,
    []
  );

  const enriched = nodes.map((n) => decorate({ ...n, status: liveStatus(n) }));
  res.write(`event: initial_state\ndata: ${JSON.stringify({ nodes: enriched })}\n\n`);

  // Keep-alive ping every 25s
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      clients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(res);
  });
});

module.exports = { router, broadcast };
