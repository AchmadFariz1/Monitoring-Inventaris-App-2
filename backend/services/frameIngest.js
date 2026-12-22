'use strict';

const { setFrame } = require('./mediaCache');
const { broadcast } = require('../routes/stream');

const MAX_FRAME_BYTES = 400 * 1024;
const MIN_INGEST_INTERVAL_MS = 200;
const lastIngestAt = new Map();

function approximateBytes(dataUrl) {
  const base64 = String(dataUrl || '').split(',')[1] || '';
  return Math.round((base64.length * 3) / 4);
}

function normalizeDimension(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 1 || rounded > 16384) return null;
  return rounded;
}

/**
 * Validate, rate-limit, store, and broadcast one JPEG frame.
 * @param {{id:number, hostname:string}} node
 * @param {object} media { dataUrl, type, width, height }
 * @param {'agent'|'browser'} source
 * @param {{remoteControlEnabled?:boolean}} [options]
 */
function ingestFrame(node, media, source, options) {
  if (!node || node.id == null) {
    return { ok: false, status: 404, message: 'Node not found' };
  }
  const payload = media && typeof media === 'object' ? media : {};
  const dataUrl = payload.dataUrl;
  const type = payload.type;
  if (!dataUrl || !/^data:image\/jpeg;base64,/i.test(String(dataUrl))) {
    return {
      ok: false,
      status: 400,
      message: 'Field dataUrl wajib berupa data:image/jpeg;base64,...',
    };
  }
  if (type !== 'screen' && type !== 'camera') {
    return { ok: false, status: 400, message: "Field type harus 'screen' atau 'camera'." };
  }
  if (approximateBytes(dataUrl) > MAX_FRAME_BYTES) {
    return {
      ok: false,
      status: 413,
      message: 'Frame terlalu besar (maks 400 KB). Kompresi ulang sebelum mengirim.',
    };
  }

  const key = String(node.id);
  const now = Date.now();
  const previous = lastIngestAt.get(key) || 0;
  if (now - previous < MIN_INGEST_INTERVAL_MS) {
    return { ok: false, status: 429, message: 'Frame terlalu cepat. Kurangi interval pengiriman.' };
  }
  lastIngestAt.set(key, now);

  const width = normalizeDimension(payload.width);
  const height = normalizeDimension(payload.height);
  const opts = options && typeof options === 'object' ? options : {};
  const remoteControlEnabled = opts.remoteControlEnabled === true;
  const frame = setFrame(node.id, dataUrl, type, source || 'agent', {
    width,
    height,
    remoteControlEnabled,
  });

  const updatedAt = Math.floor(frame.updatedAt / 1000);
  broadcast('media_frame', {
    deviceId: node.id,
    hostname: node.hostname || null,
    type,
    dataUrl,
    updatedAt,
    source: source || 'agent',
    width,
    height,
    remoteControlEnabled,
  });

  return { ok: true, status: 200, type, frame, updatedAt };
}

module.exports = { ingestFrame, MAX_FRAME_BYTES, MIN_INGEST_INTERVAL_MS };
