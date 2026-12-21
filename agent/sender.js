'use strict';

/**
 * HTTP sender for agent heartbeats and media frames.
 * Returns { ok, status, drop, nodeId? }
 *
 * Routes:
 *   payload.media present + nodeId → POST /api/devices/:id/media   (screen/camera)
 *   otherwise                      → POST /api/heartbeat
 */
async function send(backendUrl, apiKey, payload, nodeId) {
  const controller = new AbortController();
  const timeoutId  = setTimeout(() => controller.abort(), 15000); // 15s for large frames

  try {
    const base     = backendUrl.replace(/\/+$/, '');
    const hasMedia = !!(payload && payload.media && payload.media.dataUrl);
    const url = hasMedia && nodeId
      ? `${base}/api/devices/${encodeURIComponent(nodeId)}/media`
      : `${base}/api/heartbeat`;

    const res = await fetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body:    JSON.stringify(payload),
      signal:  controller.signal,
    });

    if (res.ok) {
      let body = {};
      try { body = await res.json(); } catch (_) {}
      return { ok: true, status: res.status, drop: false, nodeId: body.nodeId || null };
    }

    /* 4xx (except 401) → bad data, don't retry */
    if (res.status >= 400 && res.status < 500 && res.status !== 401) {
      const text = await res.text().catch(() => '');
      console.warn('[Sender] ' + res.status + ' ' + url + ' : ' + text.slice(0, 120));
      return { ok: false, status: res.status, drop: true };
    }

    return { ok: false, status: res.status, drop: false };
  } catch (err) {
    const code = err.code || 'UNKNOWN';
    const msg  = err.message || err.toString();
    console.warn('[Agent] Sender koneksi GAGAL ke ' + backendUrl + ' | code=' + code + ' | ' + msg);
    if (code === 'ECONNREFUSED') {
      console.warn('[Agent]   -> Pastikan backend aktif dan port 3000 terbuka di firewall server.');
    } else if (code === 'ETIMEDOUT') {
      console.warn('[Agent]   -> Waktu habis menghubungi ' + backendUrl + '. Periksa jaringan LAN.');
    }
    return { ok: false, status: null, drop: false, error: err.message };
  } finally {
    clearTimeout(timeoutId);
  }
}

module.exports = { send };
