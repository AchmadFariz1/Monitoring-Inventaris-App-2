'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { collectInventory, collectTelemetry } = require('./collector');
const cache = require('./cache');
const sender = require('./sender');
const remoteInput = require('./remoteInput');

/* ── screen capture via PowerShell System.Drawing (Windows, built-in) ─── */
/* Explicit EncoderParameters triggers Defender AMSI when combined with
   CopyFromScreen, so resize before saving with the default JPEG quality. */
function buildCaptureScript(maxWidth) {
  return [
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing;',
    '$screen=[System.Windows.Forms.Screen]::PrimaryScreen;',
    '$bounds=$screen.Bounds;',
    '$sw=[int]$bounds.Width; $sh=[int]$bounds.Height;',
    'if ($sw -lt 1 -or $sh -lt 1) { exit 2 };',
    '$maxW=' + String(maxWidth) + ';',
    '$scale=[Math]::Min(1.0, [double]$maxW / [double]$sw);',
    '$tw=[int][Math]::Max(1, [Math]::Round($sw * $scale));',
    '$th=[int][Math]::Max(1, [Math]::Round($sh * $scale));',
    '$src=New-Object System.Drawing.Bitmap($sw,$sh);',
    '$g=[System.Drawing.Graphics]::FromImage($src);',
    '$g.CopyFromScreen($bounds.Location,[System.Drawing.Point]::Empty,$bounds.Size);',
    '$dst=New-Object System.Drawing.Bitmap($tw,$th);',
    '$g2=[System.Drawing.Graphics]::FromImage($dst);',
    '$g2.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear;',
    '$g2.PixelOffsetMode=[System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality;',
    '$g2.DrawImage($src,0,0,$tw,$th);',
    '$ms=New-Object System.IO.MemoryStream;',
    '$dst.Save($ms,[System.Drawing.Imaging.ImageFormat]::Jpeg);',
    '[Console]::Out.WriteLine($tw);',
    '[Console]::Out.WriteLine($th);',
    '[Console]::Out.WriteLine([Convert]::ToBase64String($ms.ToArray()));',
    '$g.Dispose(); $g2.Dispose(); $src.Dispose(); $dst.Dispose(); $ms.Dispose();',
  ].join(' ');
}

/* Returns { dataUrl, width, height } or null if capture fails / not Windows. */
function captureScreenFrame(maxWidth) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const psScript = buildCaptureScript(maxWidth);
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, timeout: 20000 },
      (err, stdout, stderr) => {
        if (err) {
          console.warn('[Agent] screen capture exec error:', err.message);
          resolve(null);
          return;
        }
        const lines = String(stdout || '').trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (lines.length < 3) {
          if (stderr && String(stderr).trim()) {
            console.warn('[Agent] screen capture output invalid:', String(stderr).trim().slice(0, 160));
          }
          resolve(null);
          return;
        }
        const width = parseInt(lines[0], 10);
        const height = parseInt(lines[1], 10);
        const b64 = lines.slice(2).join('');
        if (!b64 || !Number.isFinite(width) || !Number.isFinite(height)) {
          resolve(null);
          return;
        }
        resolve({
          dataUrl: 'data:image/jpeg;base64,' + b64,
          width,
          height,
        });
      }
    );
  });
}

const MEDIA_FRAME_MAX_BYTES = 300 * 1024;

/* Parse CLI args: node agent/agent.js --server=http://<IP>:3000 --name=404-01 */
function parseCliArgs() {
  const args = {};
  for (const arg of process.argv.slice(2)) {
    const m = arg.match(/^--([a-zA-Z0-9_-]+)=(.+)$/);
    if (m) args[m[1]] = m[2];
  }
  return args;
}
const cliArgs = parseCliArgs();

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

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return fallback;
}

function parseIntInRange(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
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

  const backendUrl = cliArgs.server
    || process.env.SERVER_URL
    || process.env.BACKEND_URL
    || fileConfig.backendUrl
    || 'http://localhost:3000';
  const apiKey = cliArgs.apiKey || process.env.API_KEY || fileConfig.apiKey || null;
  const interval = parseIntInRange(
    cliArgs.interval || process.env.HEARTBEAT_INTERVAL || fileConfig.heartbeatInterval || fileConfig.interval || '30',
    30, 5, 300
  );
  const groupName = cliArgs.group || process.env.GROUP_NAME || fileConfig.groupName || 'LAB-404';
  const nodeId = cliArgs.nodeId || process.env.NODE_ID || fileConfig.nodeId || null;
  const mediaEnabled = parseBool(
    cliArgs['media-enabled'] !== undefined ? cliArgs['media-enabled'] : (process.env.MEDIA_ENABLED !== undefined ? process.env.MEDIA_ENABLED : fileConfig.mediaEnabled),
    true
  );
  const remoteControlEnabled = parseBool(
    cliArgs['remote-control-enabled'] !== undefined
      ? cliArgs['remote-control-enabled']
      : (process.env.REMOTE_CONTROL_ENABLED !== undefined ? process.env.REMOTE_CONTROL_ENABLED : fileConfig.remoteControlEnabled),
    false
  );
  const screenInterval = parseIntInRange(
    cliArgs['screen-interval'] || process.env.SCREEN_INTERVAL || fileConfig.screenInterval || '3',
    3, 1, 60
  );
  const maxWidth = parseIntInRange(
    cliArgs['max-width'] || process.env.SCREEN_MAX_WIDTH || fileConfig.maxWidth || '1024',
    1024, 320, 1920
  );
  const hostname = cliArgs.name
    || cliArgs.hostname
    || process.env.AGENT_HOSTNAME
    || process.env.HOSTNAME
    || fileConfig.hostname
    || os.hostname();

  return {
    backendUrl,
    apiKey,
    interval,
    groupName,
    nodeId,
    mediaEnabled,
    remoteControlEnabled,
    screenInterval,
    maxWidth,
    hostname,
  };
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
  const mediaCapable = config.mediaEnabled && process.platform === 'win32';
  const remoteCapable = config.remoteControlEnabled && remoteInput.isSupported();
  let currentNodeId = null;
  let serverReachable = false;
  let mediaLoopStarted = false;
  let remoteLoopStarted = false;
  let mediaBusy = false;

  console.log(`[Agent] Starting for ${config.backendUrl} (group: ${config.groupName}, interval: ${config.interval}s)`);
  console.log(
    `[Agent] config hostname=${config.hostname} nodeId=${config.nodeId || '-'} ` +
    `mediaEnabled=${mediaCapable} remoteControlEnabled=${remoteCapable} ` +
    `screenInterval=${config.screenInterval}s maxWidth=${config.maxWidth}`
  );

  const inventory = await collectInventory();
  /* Gunakan hostname dari arg/env agar simulasi multi-device bisa punya identitas berbeda. */
  inventory.hostname = config.hostname || inventory.hostname || 'unknown-host';
  if (inventory.details && inventory.details.os) {
    inventory.details.os.hostname = inventory.hostname;
  }
  console.log(
    `[Agent] inventory: ${inventory.hostname} | ${inventory.os_name || '-'} | ` +
    `CPU=${inventory.cpu_model || '-'} | RAM=${inventory.total_ram || '-'} MB | ` +
    `Disk=${inventory.total_disk || '-'} MB | IP=${inventory.ip_address || '-'} | MAC=${inventory.mac_address || '-'}`
  );

  let firstSend = true;
  let tickCount = 0;
  const INVENTORY_REFRESH_TICKS = 10;
  let firstFrameLogged = false;
  let lastCaptureWarnAt = 0;

  if (remoteCapable) {
    remoteInput.start();
  }

  await flushCache(config);

  async function sendMediaFrame(nodeId) {
    if (!mediaCapable || !nodeId || mediaBusy || !serverReachable) return;
    mediaBusy = true;
    try {
      const frame = await captureScreenFrame(config.maxWidth);
      if (!frame) return;
      const approxBytes = Math.round(((frame.dataUrl.split(',')[1] || '').length * 3) / 4);
      if (approxBytes > MEDIA_FRAME_MAX_BYTES) {
        const now = Date.now();
        if (now - lastCaptureWarnAt > 15000) {
          lastCaptureWarnAt = now;
          console.warn('[Agent] media frame too large (' + approxBytes + ' bytes), skipping.');
        }
        return;
      }
      const res = await sender.send(config.backendUrl, config.apiKey, {
        groupName: config.groupName,
        inventory: { hostname: inventory.hostname },
        media: {
          type: 'screen',
          dataUrl: frame.dataUrl,
          width: frame.width,
          height: frame.height,
        },
      }, nodeId);
      if (res.ok) {
        if (!firstFrameLogged) {
          firstFrameLogged = true;
          console.log(`[Agent] media frame sent (screen ${frame.width}x${frame.height}) for node ${nodeId}`);
        }
      } else if (!res.drop) {
        const errMsg = res.error || ('HTTP ' + res.status);
        console.warn(
          '[Agent] media frame GAGAL ke ' + config.backendUrl + ' | ' + errMsg + ' | node ' + nodeId
        );
      }
    } catch (err) {
      console.warn('[Agent] media loop error:', err.message);
    } finally {
      mediaBusy = false;
    }
  }

  function startMediaLoop() {
    if (mediaLoopStarted || !mediaCapable) return;
    mediaLoopStarted = true;
    let queued = false;
    setInterval(() => {
      if (queued || !currentNodeId || !serverReachable) return;
      queued = true;
      sendMediaFrame(currentNodeId).finally(() => { queued = false; });
    }, Math.max(1000, config.screenInterval * 1000));
    setTimeout(() => {
      if (currentNodeId && serverReachable) sendMediaFrame(currentNodeId);
    }, 250);
  }

  function startRemoteLoop() {
    if (remoteLoopStarted || !remoteCapable) return;
    remoteLoopStarted = true;
    let timer = null;
    const schedule = (delayMs) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(poll, Math.max(0, delayMs));
    };
    async function poll() {
      if (!currentNodeId) { schedule(2000); return; }
      if (!serverReachable) { schedule(1500); return; }
      let controller = null;
      let timeout = null;
      try {
        controller = new AbortController();
        const waitMs = 20000;
        timeout = setTimeout(() => controller.abort(), waitMs + 15000);
        const base = config.backendUrl.replace(/\/+$/, '');
        const url = base + '/api/agents/remote-commands?nodeId=' + encodeURIComponent(currentNodeId) + '&wait=' + waitMs;
        const res = await fetch(url, {
          headers: { 'x-api-key': config.apiKey },
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          schedule(15000);
          return;
        }
        if (!res.ok) {
          schedule(3000);
          return;
        }
        const data = await res.json();
        const commands = Array.isArray(data.commands) ? data.commands : [];
        for (const command of commands) remoteInput.executeRemoteCommand(command);
        if (data.remoteControlEnabled === false) {
          schedule(Number(data.retryAfterMs) || 5000);
        } else {
          schedule(0);
        }
      } catch (err) {
        schedule(2500);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    }
    schedule(0);
  }

  async function tick() {
    try {
      const telemetry = await collectTelemetry();
      const sendInventory = firstSend || tickCount % INVENTORY_REFRESH_TICKS === 0;
      tickCount += 1;
      const payload = {
        groupName: config.groupName,
        inventory: sendInventory ? inventory : { hostname: inventory.hostname },
        telemetry,
        capabilities: {
          mediaEnabled: mediaCapable,
          remoteControlEnabled: remoteCapable,
        },
      };

      const res = await sender.send(config.backendUrl, config.apiKey, payload);
      if (res.ok) {
        serverReachable = true;
        if (res.nodeId && String(res.nodeId) !== String(currentNodeId)) {
          currentNodeId = String(res.nodeId);
          console.log(`[Agent] nodeId disinkronkan dari server: ${currentNodeId} (${inventory.hostname})`);
        }
        firstSend = false;
        console.log(
          `[HEARTBEAT 200 OK] ${config.hostname} | CPU: ${telemetry.cpu_percent ?? '-'}% | RAM: ${telemetry.ram_percent ?? '-'}% | Disk: ${telemetry.disk_percent ?? '-'}%`
        );
        await flushCache(config);
        startMediaLoop();
        startRemoteLoop();
      } else {
        serverReachable = false;
        if (!res.drop) {
          const errMsg = res.error || ('HTTP ' + res.status);
          console.warn(
            `[Agent] Heartbeat GAGAL ke ${config.backendUrl}/api/heartbeat | ${errMsg} | ${config.hostname}`
          );
          console.warn(`[Agent]   -> Pastikan server backend aktif di ${config.backendUrl} dan port 3000 terbuka di firewall.`);
          cache.push(payload);
        }
      }
    } catch (err) {
      serverReachable = false;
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
  process.on('SIGINT', () => {
    remoteInput.shutdown();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    remoteInput.shutdown();
    process.exit(0);
  });
}

module.exports = { startAgent, buildCaptureScript, captureScreenFrame };
