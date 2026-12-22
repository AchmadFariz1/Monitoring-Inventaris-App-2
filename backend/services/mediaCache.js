'use strict';

/**
 * In-memory cache for live device media frames (screen / camera).
 * Keyed by deviceId (numeric). Values: { dataUrl, type, updatedAt, source }
 * sql.js writes the full DB binary on every run(), so persisting every
 * 3-5s frame to SQLite would be far too heavy. Frames live in memory only
 * and are broadcast via SSE to the dashboard.
 */
const frames = new Map();

const MAX_AGE_SECONDS = 60;

/**
 * Store the latest frame for a device.
 * @param {number|string} deviceId
 * @param {string} dataUrl  data:image/jpeg;base64,...
 * @param {string} type     'screen' | 'camera'
 * @param {string} source   'agent' | 'browser'
 * @param {{width?:number|null, height?:number|null, remoteControlEnabled?:boolean}} [meta]
 */
function setFrame(deviceId, dataUrl, type, source, meta) {
  const key = String(deviceId);
  const opts = meta && typeof meta === 'object' ? meta : {};
  const frame = {
    dataUrl,
    type,
    source,
    width: opts.width == null ? null : opts.width,
    height: opts.height == null ? null : opts.height,
    remoteControlEnabled: opts.remoteControlEnabled === true,
    updatedAt: Date.now(),
  };
  frames.set(key, frame);
  return frame;
}

/**
 * Get the latest frame for a device, or null if missing/stale.
 * @param {number|string} deviceId
 * @returns {object|null}
 */
function getFrame(deviceId) {
  const key = String(deviceId);
  const frame = frames.get(key);
  if (!frame) return null;
  if (Date.now() - frame.updatedAt > MAX_AGE_SECONDS * 1000) {
    frames.delete(key);
    return null;
  }
  return frame;
}

/**
 * Remove a device's frame (e.g. when it goes offline).
 * @param {number|string} deviceId
 */
function clearFrame(deviceId) {
  frames.delete(String(deviceId));
}

/**
 * Get all cached frames (for debugging / admin).
 * @returns {object[]}
 */
function allFrames() {
  const now = Date.now();
  const out = [];
  for (const [deviceId, frame] of frames) {
    if (now - frame.updatedAt <= MAX_AGE_SECONDS * 1000) {
      out.push({ deviceId: Number(deviceId), ...frame });
    }
  }
  return out;
}

module.exports = { setFrame, getFrame, clearFrame, allFrames };
