'use strict';

const http = require('http');

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z0-9_-]+)=(.*)$/);
    if (m) { out[m[1]] = m[2]; continue; }
    const b = arg.match(/^--([a-zA-Z0-9_-]+)$/);
    if (b) out[b[1]] = 'true';
  }
  return out;
}

function pad2(n) { return String(n).padStart(2, '0'); }

function buildNodeList(args) {
  if (args.nodes) {
    return args.nodes.split(',').map(s => s.trim()).filter(Boolean);
  }
  const count = Math.max(1, parseInt(args.count || '21', 10) || 21);
  const prefix = args.prefix || 'PC-LAB-';
  const start = Math.max(1, parseInt(args.start || '1', 10) || 1);
  const list = [];
  for (let i = 0; i < count; i++) list.push(`${prefix}${pad2(start + i)}`);
  return list;
}

const args = parseArgs(process.argv.slice(2));
const nodes = buildNodeList(args);
const server = args.server || process.env.SERVER_URL || 'http://localhost:3000';
const group = args.group || process.env.GROUP_NAME || 'LAB-404';
const intervalSec = Math.max(10, parseInt(args.interval || process.env.HEARTBEAT_INTERVAL || '25', 10) || 25);
const apiKey = args.apiKey || process.env.API_KEY || '';
const withMedia = false; // simulasi ultra-ringan: tidak kirim gambar/media
const staggerMs = Math.max(0, parseInt(args.stagger || process.env.STAGGER_MS || '200', 10) || 200);

if (nodes.length === 0) {
  console.error('[simulate-lab] Tidak ada node. Gunakan --nodes=PC-LAB-01,PC-LAB-02 atau --count=21');
  process.exit(1);
}

console.log(`[simulate-lab] Single-process mode: ${nodes.length} node simulasi`);
console.log(`[simulate-lab] Server: ${server} | Group: ${group} | Interval: ${intervalSec}s | Stagger: ${staggerMs}ms | Media: ${withMedia}`);

const base = server.replace(/\/+$/, '');
const parsedUrl = new URL(base);
const state = {};

function randRange(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

function fakeTelemetry() {
  return {
    cpu_percent: randRange(10, 80),
    ram_percent: randRange(30, 85),
    disk_percent: randRange(40, 90),
    battery_percent: randRange(40, 100),
    uptime: randRange(3600, 86400),
  };
}

function postJson(path, body, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const req = http.request({
      method: 'POST',
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 3000,
      path: path,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        'x-api-key': apiKey,
      },
      timeout: timeoutMs,
    }, (res) => {
      let chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') }); }
        catch (_) { resolve({ status: res.statusCode, body: {} }); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

async function heartbeat(hostname) {
  const st = state[hostname] || { fails: 0 };
  state[hostname] = st;
  try {
    const res = await postJson('/api/heartbeat', {
      groupName: group,
      inventory: { hostname },
      telemetry: fakeTelemetry(),
    });
    if (res.status === 200 && res.body.success) {
      st.fails = 0;
      return true;
    }
    st.fails += 1;
    return false;
  } catch (_err) {
    st.fails += 1;
    return false;
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function runAllOnce() {
  let ok = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (await heartbeat(nodes[i])) ok++;
    if (staggerMs > 0 && i < nodes.length - 1) await sleep(staggerMs);
  }
  const ts = new Date().toLocaleTimeString('id-ID');
  console.log(`[SIM ${ts}] ${ok}/${nodes.length} node heartbeat OK`);
}

async function main() {
  await runAllOnce();
  console.log(`[simulate-lab] ${nodes.length} node terdaftar. Heartbeat tiap ${intervalSec}s (stagger ${staggerMs}ms). Ctrl+C untuk berhenti.`);

  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runAllOnce();
    } finally {
      running = false;
    }
  }, intervalSec * 1000);

  process.on('SIGINT', () => {
    console.log('\n[simulate-lab] Dihentikan.');
    process.exit(0);
  });
}

main().catch(err => {
  console.error('[simulate-lab] Fatal:', err.message);
  process.exit(1);
});
