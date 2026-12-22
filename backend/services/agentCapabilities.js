'use strict';

/**
 * In-memory capability flags reported by the latest agent heartbeat.
 * Seeded/simulated lab nodes never report capabilities, so remote control
 * stays disabled for them until a real agent checks in for that node.
 */
const capabilities = new Map();

function toBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function setCapabilities(nodeId, raw) {
  const key = String(nodeId);
  const caps = raw && typeof raw === 'object' ? raw : {};
  const next = {
    mediaEnabled: toBool(caps.mediaEnabled !== undefined ? caps.mediaEnabled : caps.media_enabled),
    remoteControlEnabled: toBool(
      caps.remoteControlEnabled !== undefined ? caps.remoteControlEnabled : caps.remote_control_enabled
    ),
    updatedAt: Date.now(),
  };
  capabilities.set(key, next);
  return next;
}

function getCapabilities(nodeId) {
  return capabilities.get(String(nodeId)) || null;
}

function decorate(node) {
  if (!node) return node;
  const caps = getCapabilities(node.id);
  return Object.assign({}, node, {
    media_enabled: !!(caps && caps.mediaEnabled),
    remote_control_enabled: !!(caps && caps.remoteControlEnabled),
  });
}

function clearCapabilities(nodeId) {
  capabilities.delete(String(nodeId));
}

module.exports = {
  setCapabilities,
  getCapabilities,
  decorate,
  clearCapabilities,
};
