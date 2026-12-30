'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const express = require('express');
const session = require('express-session');

// Lightweight .env loader (supports backend/.env without external dependency)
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

loadEnvFile(path.join(__dirname, '.env'));

const db = require('./db');
const { runSeeder } = require('./services/seeder');
const { startBackgroundSync } = require('./services/meshcentralService');
const { setStreamBroadcast, clearNodeAnomalies } = require('./services/anomaly');
const { clearCapabilities } = require('./services/agentCapabilities');
const { clearNodeCommands } = require('./services/remoteControl');
const { clearFrame } = require('./services/mediaCache');

const authRoutes = require('./routes/auth');
const agentsRoutes = require('./routes/agents');
const devicesRoutes = require('./routes/devices');
const eventsRoutes = require('./routes/events');
const accountRoutes = require('./routes/account');
const { router: streamRoutes, broadcast } = require('./routes/stream');

const app = express();
app.set('trust proxy', 1);
const PORT = parseInt(process.env.PORT, 10) || 3000;
function getLanIpv4() {
  const results = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal && iface.address) {
        results.push(iface.address);
      }
    }
  }
  return results;
}

const OFFLINE_THRESHOLD_SECONDS = 90;

// Wire SSE broadcast into anomaly service
setStreamBroadcast(broadcast);

// CORS whitelist (supports GitHub Pages + localhost + LAN)
const DEFAULT_CORS_ORIGINS = [
  'https://achmadfariz1.github.io',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://10.167.141.252:3000',
];
const envCorsOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((x) => x.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const allowedOrigins = new Set([...DEFAULT_CORS_ORIGINS, ...envCorsOrigins]);

app.use((req, res, next) => {
  const origin = (req.headers.origin || '').replace(/\/+$/, '');
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-api-key');
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '5mb' }));

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  throw new Error('SESSION_SECRET wajib diatur di backend/.env.');
}

app.use(
  session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      maxAge: 24 * 60 * 60 * 1000,
    },
  })
);

// Serve dashboard/ as static root
const dashboardDir = path.join(__dirname, '..', 'dashboard');
app.use(express.static(dashboardDir));

// Mount API and auth routes
app.use('/', authRoutes);
app.use('/', agentsRoutes);
app.use('/', devicesRoutes);
app.use('/', eventsRoutes);
app.use('/', accountRoutes);
app.use('/', streamRoutes);

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ ok: true, port: PORT, timestamp: Math.floor(Date.now() / 1000) });
});

// Quick connectivity test endpoint (accessible from any LAN PC without auth)
app.get('/api/ping', (req, res) => {
  res.json({ ok: true, serverTime: Math.floor(Date.now() / 1000) });
});

// Server info endpoint for "Connect Agent" modal (LAN IP, port, agent command)
app.get('/api/server-info', (req, res) => {
  const lans = getLanIpv4();
  res.json({
    ok: true,
    port: PORT,
    lanIps: lans,
    primaryIp: lans[0] || '127.0.0.1',
    agentCommand: (lans[0] ? 'node agent/agent.js --server=http://' + lans[0] + ':3000' : 'node agent/agent.js --server=http://localhost:3000'),
  });
});

// Request logger for non-localhost clients (LAN agent/dashboard)
app.use((req, res, next) => {
  const ip = req.ip || req.connection.remoteAddress || req.socket.remoteAddress || 'unknown';
  const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('::ffff:127.');
  if (!isLocal && req.path.startsWith('/api/')) {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      const bodyHost = (req.body && req.body.inventory && req.body.inventory.hostname) || '';
      console.log(`[LAN-REQ] ${req.method} ${req.path} from=${ip} hostname=${bodyHost} status=${res.statusCode} ${duration}ms`);
    });
  }
  next();
});

// Unmatched routes: API paths always receive JSON (never Express HTML 404).
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, error: 'Endpoint tidak ditemukan: ' + req.path });
  }
  res.status(404).send('Not Found');
});

// Error handler: API paths must always receive JSON, even on uncaught errors.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (req.path && req.path.startsWith('/api/')) {
    return res.status(err.status || 500).json({ success: false, error: (err && err.message) || 'Internal server error' });
  }
  if (res.headersSent) return next(err);
  res.status(err.status || 500).send((err && err.message) || 'Internal Server Error');
});

// Ensure configured API_KEY exists and is active in api_keys
function ensureConfiguredApiKey() {
  const envKey = process.env.API_KEY;
  if (!envKey) return;
  const existing = db.get('SELECT id FROM api_keys WHERE key_value = ?', [envKey]);
  if (!existing) {
    const admin = db.get('SELECT id FROM users ORDER BY id ASC LIMIT 1');
    const userId = admin ? admin.id : 1;
    db.run(
      'INSERT INTO api_keys (key_value, label, user_id, is_active) VALUES (?, ?, ?, 1)',
      [envKey, 'Configured Env Key', userId]
    );
  }
}

// Periodic offline detector (every 60 seconds)
function startOfflineMonitor() {
  setInterval(() => {
    try {
      const now = Math.floor(Date.now() / 1000);
      const staleNodes = db.all(
        `SELECT * FROM nodes WHERE status = 'online' AND (last_seen IS NULL OR (? - last_seen) >= ?)`,
        [now, OFFLINE_THRESHOLD_SECONDS]
      );

      for (const node of staleNodes) {
        db.run("UPDATE nodes SET status = 'offline' WHERE id = ?", [node.id]);
        clearNodeAnomalies(node.id);
        clearCapabilities(node.id);
        clearNodeCommands(node.id);
        clearFrame(node.id);
        db.run(
          'INSERT INTO events (event_type, node_id, group_id, description, created_at) VALUES (?, ?, ?, ?, ?)',
          [
            'offline',
            node.id,
            node.group_id,
            `Device Offline: ${node.hostname} tidak merespons lebih dari ${OFFLINE_THRESHOLD_SECONDS} detik`,
            now,
          ]
        );
        broadcast('node_offline', {
          id: node.id,
          hostname: node.hostname,
          status: 'offline',
          last_seen: node.last_seen,
        });
      }
    } catch (err) {
      console.error('[OfflineMonitor] Error:', err);
    }
  }, 60000);
}

async function startServer() {
  await db.initDb();
  await runSeeder(db);
  // Refresh last_seen for seeded "online" nodes so they appear online at startup
  const freshNow = Math.floor(Date.now() / 1000);
  db.run("UPDATE nodes SET last_seen = ? WHERE status = 'online'", [freshNow]);
  ensureConfiguredApiKey();
  startOfflineMonitor();

  return new Promise((resolve) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      const lans = getLanIpv4();
      const lanUrls = lans.map(ip => `http://${ip}:${PORT}`).join(', ') || `http://localhost:${PORT}`;
      console.log(`[Backend] EITSS server listening on http://0.0.0.0:${PORT}`);
      console.log(`[Backend] Akses LAN (PC lain): ${lanUrls}`);
      startBackgroundSync();
      resolve(server);
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Backend] Fatal error:', err);
    process.exit(1);
  });
}

module.exports = { app, startServer };


