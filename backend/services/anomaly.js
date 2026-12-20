'use strict';

const db = require('../db');

// In-memory map to track active anomaly states per node
// Map<nodeId, Set<metric>> where metric = 'cpu' | 'ram' | 'disk'
const activeAnomalies = new Map();

// Will be set by stream.js via setStreamBroadcast()
let broadcastFn = null;

function setStreamBroadcast(fn) {
  broadcastFn = fn;
}

function broadcast(eventName, data) {
  if (broadcastFn) {
    broadcastFn(eventName, data);
  }
}

/**
 * Detect anomalies for a node's telemetry data
 * @param {number} nodeId
 * @param {object} telemetry - { cpu_percent, ram_percent, disk_percent, battery_percent, uptime }
 * @param {number} userId - owner user ID for settings lookup
 * @param {object} nodeInfo - { hostname } for event descriptions
 */
async function detectAnomalies(nodeId, telemetry, userId, nodeInfo) {
  // Load user settings for thresholds (default if not found)
  let settings = db.get('SELECT * FROM settings WHERE user_id = ?', [userId]);
  if (!settings) {
    settings = { cpu_threshold: 90, ram_threshold: 85, disk_threshold: 90 };
  }

  if (!activeAnomalies.has(nodeId)) {
    activeAnomalies.set(nodeId, new Set());
  }
  const currentAnomalies = activeAnomalies.get(nodeId);
  const hostname = (nodeInfo && nodeInfo.hostname) ? nodeInfo.hostname : `Node #${nodeId}`;

  const checks = [
    { metric: 'cpu', value: telemetry.cpu_percent, threshold: settings.cpu_threshold, label: 'CPU' },
    { metric: 'ram', value: telemetry.ram_percent, threshold: settings.ram_threshold, label: 'RAM' },
    { metric: 'disk', value: telemetry.disk_percent, threshold: settings.disk_threshold, label: 'Disk' },
  ];

  for (const check of checks) {
    if (check.value === null || check.value === undefined) continue;

    const isAnomaly = check.value > check.threshold;
    const wasAnomaly = currentAnomalies.has(check.metric);

    if (isAnomaly && !wasAnomaly) {
      // New anomaly detected
      currentAnomalies.add(check.metric);
      const description = `${check.label} anomaly on ${hostname}: ${check.value.toFixed(1)}% > threshold ${check.threshold}%`;

      db.run(
        'INSERT INTO events (event_type, node_id, description, created_at) VALUES (?, ?, ?, ?)',
        ['anomaly', nodeId, description, Math.floor(Date.now() / 1000)]
      );

      broadcast('anomaly', {
        type: 'anomaly',
        node_id: nodeId,
        node_name: hostname,
        metric: check.metric,
        value: check.value,
        threshold: check.threshold,
        description,
      });

    } else if (!isAnomaly && wasAnomaly) {
      // Recovery from anomaly
      currentAnomalies.delete(check.metric);
      const description = `${check.label} recovered on ${hostname}: ${check.value.toFixed(1)}% <= threshold ${check.threshold}%`;

      db.run(
        'INSERT INTO events (event_type, node_id, description, created_at) VALUES (?, ?, ?, ?)',
        ['recovery', nodeId, description, Math.floor(Date.now() / 1000)]
      );

      broadcast('recovery', {
        type: 'recovery',
        node_id: nodeId,
        node_name: hostname,
        metric: check.metric,
        value: check.value,
        threshold: check.threshold,
        description,
      });
    }
  }
}

function clearNodeAnomalies(nodeId) {
  activeAnomalies.delete(nodeId);
}

module.exports = { detectAnomalies, setStreamBroadcast, clearNodeAnomalies };
