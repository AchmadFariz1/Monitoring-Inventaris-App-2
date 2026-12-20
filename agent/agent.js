'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { collectInventory, collectTelemetry } = require('./collector');
const cache = require('./cache');
const sender = require('./sender');

/* ── screen capture via PowerShell System.Drawing (Windows, built-in) ─── */
/* Returns data:image/jpeg;base64,... or null if capture fails / not Windows. */
function captureScreenBase64() {
  if (process.platform !== 'win32') return null;
  const psScript =
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing;' +
    '$screen=[System.Windows.Forms.Screen]::PrimaryScreen;' +
    '$bounds=$screen.Bounds;' +
    '$bmp=[System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height);' +
    '$g=[System.Drawing.Graphics]::FromImage($bmp);' +
    '$g.CopyFromScreen($bounds.Location,[System.Drawing.Point]::Empty,$bounds.Size);' +
    '$ms=New-Object System.IO.MemoryStream;' +
    '$bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Jpeg);' +
    '[Convert]::ToBase64String($ms.ToArray());';
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { encoding: 'buffer', maxBuffer: 512 * 1024, timeout: 15000 },
      (err, stdout, stderr) => {
        if (err) {
          console.warn('[Agent] screen capture exec error:', err.message);
          resolve(null);
          return;
        }
        const b64 = String(stdout || '').trim();
        if (!b64) { resolve(null); return; }
        resolve('data:image/jpeg;base64,' + b64);
      }
    );
  });
}

const MEDIA_SEND_INTERVAL_TICKS = 1;   /* send a frame every heartbeat tick */
const MEDIA_FRAME_MAX_BYTES = 250 * 1024;

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function loadConfig() {
  loadEnvFile(path.join(__dirname, '.env'));

  let fileConfig = {};
  const configPath = path.join(__dirname, 'config.json');
  if (fs.existsSync(configPath)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      console.warn('[Agent] config.json parse error:', err.message);
    }
  }

  const backendUrl = process.env.BACKEND_URL || fileConfig.backendUrl || 'http://localhost:3000';
  const apiKey = process.env.API_KEY || fileConfig.apiKey || null;
  const interval = parseInt(process.env.HEARTBEAT_INTERVAL || fileConfig.heartbeatInterval || '30', 10);
  const groupName = process.env.GROUP_NAME || fileConfig.groupName || 'LAB-404';
  const nodeId = process.env.NODE_ID || fileConfig.nodeId || null;
  const mediaEnabled = String(process.env.MEDIA_ENABLED || fileConfig.mediaEnabled || 'true') === 'true';

  return { backendUrl, apiKey, interval, groupName, nodeId, mediaEnabled };
}

async function flushCache(config) {
  if (!config.apiKey) return;
  const pending = cache.getAll();
  if (pending.length === 0) return;
  let sentCount = 0;
  for (const payload of pending) {
    const res = await sender.send(config.backendUrl, config.apiKey, payload);
    if (res.ok) sentCount++;
    else break;
  }
  if (sentCount > 0) {
    cache.removeFirst(sentCount);
    console.log(`[Agent] Flushed ${sentCount} cached heartbeat(s).`);
  }
}

async function startAgent() {
  const config = loadConfig();
  console.log(`[Agent] Starting for ${config.backendUrl} (group: ${config.groupName}, interval: ${config.interval}s)`);
  console.log(`[Agent] config nodeId=${config.nodeId} mediaEnabled=${config.mediaEnabled} envNODE_ID=${process.env.NODE_ID} envMEDIA_ENABLED=${process.env.MEDIA_ENABLED}`);

  const inventory = await collectInventory();
  let firstSend = true;
  let mediaTick = 0;

  await flushCache(config);

  async function sendMediaFrame(type) {
    if (!config.mediaEnabled || !config.nodeId) return;
    const dataUrl = await captureScreenBase64();
    if (!dataUrl) return;
    /* Keep under ~250 KB: desktop-screenshot buffer is usually small; if larger, skip. */
    const approxBytes = Math.round(((dataUrl.split(',')[1] || '').length * 3) / 4);
    if (approxBytes > MEDIA_FRAME_MAX_BYTES) {
      console.warn('[Agent] media frame too large (' + approxBytes + ' bytes), skipping.');
      return;
    }
    const res = await sender.send(config.backendUrl, config.apiKey, {
      groupName: config.groupName,
      inventory: { hostname: inventory.hostname },
      media: { type: type, dataUrl: dataUrl },
    }, config.nodeId);
    if (res.ok) {
      console.log('[Agent] media frame sent (' + type + ') for node ' + config.nodeId);
    } else if (!res.drop) {
      console.warn('[Agent] media frame failed (' + (res.status || res.error || 'offline') + ').');
    }
  }

  async function tick() {
    try {
      const telemetry = await collectTelemetry();
      const payload = {
        groupName: config.groupName,
        inventory: firstSend ? inventory : { hostname: inventory.hostname },
        telemetry,
      };

      const res = await sender.send(config.backendUrl, config.apiKey, payload);
      if (res.ok) {
        firstSend = false;
        console.log(
          `[HEARTBEAT 200 OK] ${inventory.hostname} | CPU: ${telemetry.cpu_percent ?? '-'}% | RAM: ${telemetry.ram_percent ?? '-'}% | Disk: ${telemetry.disk_percent ?? '-'}%`
        );
        await flushCache(config);

        /* Periodic screen capture (only when nodeId + media enabled) */
        if (config.mediaEnabled && config.nodeId) {
          mediaTick += 1;
          if (mediaTick >= MEDIA_SEND_INTERVAL_TICKS) {
            mediaTick = 0;
            await sendMediaFrame('screen');
          }
        }
      } else if (!res.drop) {
        console.warn(`[Agent] Heartbeat failed (${res.status || res.error || 'offline'}), caching payload.`);
        cache.push(payload);
      }
    } catch (err) {
      console.error('[Agent] Tick error:', err.message);
    }
  }

  // Send initial heartbeat immediately
  await tick();

  // Schedule periodic heartbeats
  setInterval(tick, config.interval * 1000);
}

if (require.main === module) {
  startAgent().catch((err) => {
    console.error('[Agent] Fatal error:', err);
    process.exit(1);
  });
}

module.exports = { startAgent };
