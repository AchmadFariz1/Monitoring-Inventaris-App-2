'use strict';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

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
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadEnvFile(path.join(__dirname, '..', '.env'));

// ---------------------------------------------------------------------------
// Helper: generate a realistic MAC address
// ---------------------------------------------------------------------------
function randomMac(prefix) {
  const hex = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return `${prefix}:${hex()}:${hex()}:${hex()}`;
}

// ---------------------------------------------------------------------------
// Node templates
// ---------------------------------------------------------------------------

/** Build a Windows node spec */
function windowsNode(index, groupId, apiKeyId, now) {
  const cpus = [
    { model: 'Intel Core i5-11400', cores: 6, clock: 2.6 },
    { model: 'Intel Core i7-11700', cores: 8, clock: 2.5 },
    { model: 'Intel Core i9-11900', cores: 8, clock: 2.5 },
    { model: 'Intel Core i5-12400', cores: 6, clock: 2.5 },
    { model: 'Intel Core i7-12700', cores: 12, clock: 2.1 },
  ];
  const rams = [8192, 16384, 32768]; // MB
  const disks = [262144, 524288, 1048576]; // MB (256 / 512 / 1024 GB)
  const cpu = cpus[(index - 1) % cpus.length];
  const isOffline = index >= 19; // PC-LAB-19,20,21 offline
  const lastSeen = isOffline ? now - 120 : now;

  return {
    groupId,
    hostname: `PC-LAB-${String(index).padStart(2, '0')}`,
    os_name: 'Windows 11',
    os_platform: 'win32',
    architecture: 'x64',
    cpu_model: cpu.model,
    cpu_cores: cpu.cores,
    cpu_clock: cpu.clock,
    total_ram: rams[(index - 1) % rams.length],
    total_disk: disks[(index - 1) % disks.length],
    ip_address: `192.168.1.${index}`,
    mac_address: randomMac(`AA:BB:CC:${String(index).padStart(2, '0')}`),
    apiKeyId,
    last_seen: lastSeen,
    status: isOffline ? 'offline' : 'online',
  };
}

/** Build a Linux node spec for LAB-404 */
function linuxLabNode(index, groupId, apiKeyId, now) {
  const cpus = [
    { model: 'Intel Core i5-10400', cores: 6, clock: 2.9 },
    { model: 'AMD Ryzen 5 5600X', cores: 6, clock: 3.7 },
    { model: 'Intel Core i7-10700', cores: 8, clock: 2.9 },
    { model: 'AMD Ryzen 7 5700X', cores: 8, clock: 3.4 },
  ];
  const cpu = cpus[(index - 1) % cpus.length];
  return {
    groupId,
    hostname: `PC-LAB-${String(index).padStart(2, '0')}`,
    os_name: 'Ubuntu 22.04 LTS',
    os_platform: 'linux',
    architecture: 'x64',
    cpu_model: cpu.model,
    cpu_cores: cpu.cores,
    cpu_clock: cpu.clock,
    total_ram: 16384,
    total_disk: 524288,
    ip_address: `192.168.1.${index}`,
    mac_address: randomMac(`AA:BB:DD:${String(index).padStart(2, '0')}`),
    apiKeyId,
    last_seen: now,
    status: 'online',
  };
}

/** Build a macOS node spec for LAB-404 */
function macNode(index, groupId, apiKeyId, now) {
  const isMac = index === 20;
  return {
    groupId,
    hostname: `PC-LAB-${String(index).padStart(2, '0')}`,
    os_name: 'macOS 13 Ventura',
    os_platform: 'darwin',
    architecture: isMac ? 'arm64' : 'x64',
    cpu_model: isMac ? 'Apple M1' : 'Intel Core i7-9750H',
    cpu_cores: isMac ? 8 : 6,
    cpu_clock: isMac ? 3.2 : 2.6,
    total_ram: 16384,
    total_disk: 524288,
    ip_address: `192.168.1.${index}`,
    mac_address: randomMac(`AA:BB:EE:${String(index).padStart(2, '0')}`),
    apiKeyId,
    last_seen: now,
    status: 'online',
  };
}

// ---------------------------------------------------------------------------
// Telemetry generator
// ---------------------------------------------------------------------------
function generateTelemetry(nodeId, baseTime, count = 5, highLoad = false) {
  const records = [];
  for (let i = 0; i < count; i++) {
    const offset = (count - 1 - i) * 30; // 30-second intervals, oldest first
    records.push({
      node_id: nodeId,
      cpu_percent: highLoad
        ? 70 + Math.random() * 25
        : 10 + Math.random() * 50,
      ram_percent: highLoad
        ? 65 + Math.random() * 30
        : 20 + Math.random() * 50,
      disk_percent: 20 + Math.random() * 60,
      battery_percent: null,
      uptime: 3600 + Math.random() * 86400,
      recorded_at: baseTime - offset,
    });
  }
  return records;
}

// ---------------------------------------------------------------------------
// Main seeder
// ---------------------------------------------------------------------------
async function runSeeder(dbModule) {
  const { run, get, all } = dbModule;

  // --- Check seeder_done flag ---
  const existing = get(
    'SELECT seeder_done FROM settings WHERE user_id = 1'
  );
  if (existing && existing.seeder_done === 1) {
    console.log('[Seeder] Already seeded — skipping.');
    return;
  }

  console.log('[Seeder] Starting data seed…');

  const now = Math.floor(Date.now() / 1000);

  // -------------------------------------------------------------------------
  // 1. Admin user
  // -------------------------------------------------------------------------
  const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword) {
  throw new Error('ADMIN_PASSWORD wajib diatur di backend/.env sebelum seeding.');
}
  const passwordHash = await bcrypt.hash(adminPassword, 10);

  run(
    `INSERT OR IGNORE INTO users (email, password_hash, username, theme, role)
     VALUES (?, ?, ?, ?, ?)`,
    ['admin@eitss.local', passwordHash, 'Asisten1', 'light', 'admin']
  );
  const adminUser = get('SELECT id FROM users WHERE email = ?', ['admin@eitss.local']);
  const adminId = adminUser.id;

  // -------------------------------------------------------------------------
  // 2. API key for admin
  // -------------------------------------------------------------------------
  const apiKeyValue = process.env.API_KEY;
if (!apiKeyValue) {
  throw new Error('API_KEY wajib diatur di backend/.env sebelum seeding.');
}
  run(
    `INSERT OR IGNORE INTO api_keys (key_value, label, user_id, is_active)
     VALUES (?, ?, ?, 1)`,
    [apiKeyValue, 'Default Admin Key', adminId]
  );
  const apiKeyRow = get('SELECT id FROM api_keys WHERE key_value = ?', [apiKeyValue]);
  const apiKeyId = apiKeyRow.id;

  // -------------------------------------------------------------------------
  // 3. Groups
  // -------------------------------------------------------------------------
  run(
    `INSERT OR IGNORE INTO groups (name, rights, user_id) VALUES (?, ?, ?)`,
    ['LAB-404', 'Partial Rights', adminId]
  );
  run(
    `INSERT OR IGNORE INTO groups (name, rights, user_id) VALUES (?, ?, ?)`,
    ['Android-Devices', 'Partial Rights', adminId]
  );
  run(
    `INSERT OR IGNORE INTO groups (name, rights, user_id) VALUES (?, ?, ?)`,
    ['Server-Lab', 'Full Rights', adminId]
  );

  const lab404 = get('SELECT id FROM groups WHERE name = ?', ['LAB-404']);
  const androidGrp = get('SELECT id FROM groups WHERE name = ?', ['Android-Devices']);
  const serverGrp = get('SELECT id FROM groups WHERE name = ?', ['Server-Lab']);

  const lab404Id = lab404.id;
  const androidGrpId = androidGrp.id;
  const serverGrpId = serverGrp.id;

  // -------------------------------------------------------------------------
  // 4. LAB-404 nodes: 15 Windows + 4 Linux + 2 macOS = 21 total
  //    Indices 1–15 → Windows, 16–19 → Linux, 20–21 → macOS
  //    PC-LAB-19, 20, 21 → offline (last_seen = now - 120)
  // -------------------------------------------------------------------------
  const lab404NodeIds = [];

  for (let i = 1; i <= 15; i++) {
    const spec = windowsNode(i, lab404Id, apiKeyId, now);
    const { lastInsertRowid } = run(
      `INSERT INTO nodes
        (group_id, hostname, os_name, os_platform, architecture,
         cpu_model, cpu_cores, cpu_clock, total_ram, total_disk,
         ip_address, mac_address, api_key_id, last_seen, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        spec.groupId, spec.hostname, spec.os_name, spec.os_platform,
        spec.architecture, spec.cpu_model, spec.cpu_cores, spec.cpu_clock,
        spec.total_ram, spec.total_disk, spec.ip_address, spec.mac_address,
        spec.apiKeyId, spec.last_seen, spec.status,
      ]
    );
    lab404NodeIds.push(lastInsertRowid);
  }

  for (let i = 16; i <= 19; i++) {
    const spec = linuxLabNode(i, lab404Id, apiKeyId, now);
    // PC-LAB-19 is offline
    if (i === 19) {
      spec.last_seen = now - 120;
      spec.status = 'offline';
    }
    const { lastInsertRowid } = run(
      `INSERT INTO nodes
        (group_id, hostname, os_name, os_platform, architecture,
         cpu_model, cpu_cores, cpu_clock, total_ram, total_disk,
         ip_address, mac_address, api_key_id, last_seen, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        spec.groupId, spec.hostname, spec.os_name, spec.os_platform,
        spec.architecture, spec.cpu_model, spec.cpu_cores, spec.cpu_clock,
        spec.total_ram, spec.total_disk, spec.ip_address, spec.mac_address,
        spec.apiKeyId, spec.last_seen, spec.status,
      ]
    );
    lab404NodeIds.push(lastInsertRowid);
  }

  for (let i = 20; i <= 21; i++) {
    const spec = macNode(i, lab404Id, apiKeyId, now);
    // PC-LAB-21 is offline
    if (i === 21) {
      spec.last_seen = now - 120;
      spec.status = 'offline';
    }
    const { lastInsertRowid } = run(
      `INSERT INTO nodes
        (group_id, hostname, os_name, os_platform, architecture,
         cpu_model, cpu_cores, cpu_clock, total_ram, total_disk,
         ip_address, mac_address, api_key_id, last_seen, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        spec.groupId, spec.hostname, spec.os_name, spec.os_platform,
        spec.architecture, spec.cpu_model, spec.cpu_cores, spec.cpu_clock,
        spec.total_ram, spec.total_disk, spec.ip_address, spec.mac_address,
        spec.apiKeyId, spec.last_seen, spec.status,
      ]
    );
    lab404NodeIds.push(lastInsertRowid);
  }

  // -------------------------------------------------------------------------
  // 5. Android-Devices nodes (3)
  // -------------------------------------------------------------------------
  const androidNodeIds = [];
  const androidSpecs = [
    {
      hostname: 'ANDROID-01', os_name: 'Android 13', os_platform: 'android',
      architecture: 'arm64', cpu_model: 'Qualcomm Snapdragon 888', cpu_cores: 8, cpu_clock: 2.84,
      total_ram: 8192, total_disk: 131072, ip_address: '192.168.2.1',
      mac_address: randomMac('CC:DD:EE:01'),
    },
    {
      hostname: 'ANDROID-02', os_name: 'Android 12', os_platform: 'android',
      architecture: 'arm64', cpu_model: 'MediaTek Dimensity 1200', cpu_cores: 8, cpu_clock: 3.0,
      total_ram: 6144, total_disk: 131072, ip_address: '192.168.2.2',
      mac_address: randomMac('CC:DD:EE:02'),
    },
    {
      hostname: 'ANDROID-03', os_name: 'Android 11', os_platform: 'android',
      architecture: 'arm64', cpu_model: 'Samsung Exynos 2100', cpu_cores: 8, cpu_clock: 2.9,
      total_ram: 8192, total_disk: 262144, ip_address: '192.168.2.3',
      mac_address: randomMac('CC:DD:EE:03'),
    },
  ];

  for (const spec of androidSpecs) {
    const { lastInsertRowid } = run(
      `INSERT INTO nodes
        (group_id, hostname, os_name, os_platform, architecture,
         cpu_model, cpu_cores, cpu_clock, total_ram, total_disk,
         ip_address, mac_address, api_key_id, last_seen, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        androidGrpId, spec.hostname, spec.os_name, spec.os_platform,
        spec.architecture, spec.cpu_model, spec.cpu_cores, spec.cpu_clock,
        spec.total_ram, spec.total_disk, spec.ip_address, spec.mac_address,
        apiKeyId, now, 'online',
      ]
    );
    androidNodeIds.push(lastInsertRowid);
  }

  // -------------------------------------------------------------------------
  // 6. Server-Lab nodes (2, high load)
  // -------------------------------------------------------------------------
  const serverNodeIds = [];
  const serverSpecs = [
    {
      hostname: 'SERVER-01', os_name: 'Ubuntu Server 22.04 LTS', os_platform: 'linux',
      architecture: 'x64', cpu_model: 'Intel Xeon E5-2680 v4', cpu_cores: 14, cpu_clock: 2.4,
      total_ram: 65536, total_disk: 2097152, ip_address: '192.168.3.1',
      mac_address: randomMac('DD:EE:FF:01'),
    },
    {
      hostname: 'SERVER-02', os_name: 'Ubuntu Server 22.04 LTS', os_platform: 'linux',
      architecture: 'x64', cpu_model: 'AMD EPYC 7742', cpu_cores: 64, cpu_clock: 2.25,
      total_ram: 131072, total_disk: 4194304, ip_address: '192.168.3.2',
      mac_address: randomMac('DD:EE:FF:02'),
    },
  ];

  for (const spec of serverSpecs) {
    const { lastInsertRowid } = run(
      `INSERT INTO nodes
        (group_id, hostname, os_name, os_platform, architecture,
         cpu_model, cpu_cores, cpu_clock, total_ram, total_disk,
         ip_address, mac_address, api_key_id, last_seen, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        serverGrpId, spec.hostname, spec.os_name, spec.os_platform,
        spec.architecture, spec.cpu_model, spec.cpu_cores, spec.cpu_clock,
        spec.total_ram, spec.total_disk, spec.ip_address, spec.mac_address,
        apiKeyId, now, 'online',
      ]
    );
    serverNodeIds.push(lastInsertRowid);
  }

  // -------------------------------------------------------------------------
  // 7. Telemetry for every node
  // -------------------------------------------------------------------------
  for (const nodeId of lab404NodeIds) {
    const records = generateTelemetry(nodeId, now, 5, false);
    for (const r of records) {
      run(
        `INSERT INTO telemetry
          (node_id, cpu_percent, ram_percent, disk_percent, battery_percent, uptime, recorded_at)
         VALUES (?,?,?,?,?,?,?)`,
        [r.node_id, r.cpu_percent, r.ram_percent, r.disk_percent, r.battery_percent, r.uptime, r.recorded_at]
      );
    }
  }

  for (const nodeId of androidNodeIds) {
    const records = generateTelemetry(nodeId, now, 5, false);
    for (const r of records) {
      // Android has battery
      r.battery_percent = 20 + Math.random() * 80;
      run(
        `INSERT INTO telemetry
          (node_id, cpu_percent, ram_percent, disk_percent, battery_percent, uptime, recorded_at)
         VALUES (?,?,?,?,?,?,?)`,
        [r.node_id, r.cpu_percent, r.ram_percent, r.disk_percent, r.battery_percent, r.uptime, r.recorded_at]
      );
    }
  }

  for (const nodeId of serverNodeIds) {
    const records = generateTelemetry(nodeId, now, 5, true);
    for (const r of records) {
      run(
        `INSERT INTO telemetry
          (node_id, cpu_percent, ram_percent, disk_percent, battery_percent, uptime, recorded_at)
         VALUES (?,?,?,?,?,?,?)`,
        [r.node_id, r.cpu_percent, r.ram_percent, r.disk_percent, r.battery_percent, r.uptime, r.recorded_at]
      );
    }
  }

  // -------------------------------------------------------------------------
  // 8. Events (25 total)
  //    Timestamps: 2026-07-11 and 2026-07-12
  // -------------------------------------------------------------------------
  // Unix timestamps for those dates (UTC midnight)
  const day1 = Math.floor(new Date('2026-07-11T00:00:00Z').getTime() / 1000);
  const day2 = Math.floor(new Date('2026-07-12T00:00:00Z').getTime() / 1000);

  const allNodeIds = [...lab404NodeIds, ...androidNodeIds, ...serverNodeIds];

  // Helper to pick a node id by sequential index (cycle)
  const pickNode = (i) => allNodeIds[i % allNodeIds.length];

  const eventTemplates = [
    // Day 1 — 13 events
    { type: 'powered_on', node: 0, group: null, desc: 'Device Powered On: PC-LAB-01 bergabung ke jaringan', ts: day1 + 3600 },
    { type: 'powered_on', node: 1, group: null, desc: 'Device Powered On: PC-LAB-02 bergabung ke jaringan', ts: day1 + 3620 },
    { type: 'powered_on', node: 2, group: null, desc: 'Device Powered On: PC-LAB-03 bergabung ke jaringan', ts: day1 + 3640 },
    { type: 'powered_on', node: 21, group: null, desc: 'Device Powered On: ANDROID-01 bergabung ke jaringan', ts: day1 + 4200 },
    { type: 'powered_on', node: 23, group: null, desc: 'Device Powered On: SERVER-01 bergabung ke jaringan', ts: day1 + 4300 },
    { type: 'anomaly',    node: 23, group: null, desc: 'CPU anomaly: SERVER-01 CPU 92% > threshold 90%', ts: day1 + 7200 },
    { type: 'anomaly',    node: 24, group: null, desc: 'RAM anomaly: SERVER-02 RAM 88% > threshold 85%', ts: day1 + 7500 },
    { type: 'offline',    node: 18, group: null, desc: 'Device Offline: PC-LAB-19 tidak merespons lebih dari 60 detik', ts: day1 + 10800 },
    { type: 'offline',    node: 20, group: null, desc: 'Device Offline: PC-LAB-21 tidak merespons lebih dari 60 detik', ts: day1 + 11000 },
    { type: 'recovery',   node: 23, group: null, desc: 'Recovery: SERVER-01 CPU kembali normal (75%)', ts: day1 + 14400 },
    { type: 'group_change', node: null, group: lab404Id, desc: 'Group Change: 2 node ditambahkan ke grup LAB-404', ts: day1 + 18000 },
    { type: 'anomaly',    node: 24, group: null, desc: 'Disk anomaly: SERVER-02 Disk 91% > threshold 90%', ts: day1 + 21600 },
    { type: 'recovery',   node: 24, group: null, desc: 'Recovery: SERVER-02 RAM kembali normal (72%)', ts: day1 + 25200 },
    // Day 2 — 12 events
    { type: 'powered_on', node: 4, group: null, desc: 'Device Powered On: PC-LAB-05 bergabung ke jaringan', ts: day2 + 3600 },
    { type: 'powered_on', node: 5, group: null, desc: 'Device Powered On: PC-LAB-06 bergabung ke jaringan', ts: day2 + 3620 },
    { type: 'powered_on', node: 22, group: null, desc: 'Device Powered On: ANDROID-02 bergabung ke jaringan', ts: day2 + 4000 },
    { type: 'anomaly',    node: 15, group: null, desc: 'CPU anomaly: PC-LAB-16 CPU 93% > threshold 90%', ts: day2 + 7200 },
    { type: 'anomaly',    node: 16, group: null, desc: 'RAM anomaly: PC-LAB-17 RAM 87% > threshold 85%', ts: day2 + 7800 },
    { type: 'offline',    node: 19, group: null, desc: 'Device Offline: PC-LAB-20 tidak merespons lebih dari 60 detik', ts: day2 + 9000 },
    { type: 'recovery',   node: 15, group: null, desc: 'Recovery: PC-LAB-16 CPU kembali normal (68%)', ts: day2 + 10800 },
    { type: 'group_change', node: null, group: androidGrpId, desc: 'Group Change: ANDROID-03 dipindahkan ke grup Android-Devices', ts: day2 + 14400 },
    { type: 'powered_on', node: 6, group: null, desc: 'Device Powered On: PC-LAB-07 bergabung ke jaringan', ts: day2 + 18000 },
    { type: 'anomaly',    node: 23, group: null, desc: 'CPU anomaly: SERVER-01 CPU 95% > threshold 90%', ts: day2 + 21600 },
    { type: 'recovery',   node: 24, group: null, desc: 'Recovery: SERVER-02 Disk kembali normal (78%)', ts: day2 + 25200 },
    { type: 'recovery',   node: 23, group: null, desc: 'Recovery: SERVER-01 CPU kembali normal (81%)', ts: day2 + 28800 },
  ];

  for (const ev of eventTemplates) {
    const nodeId = ev.node !== null ? pickNode(ev.node) : null;
    run(
      `INSERT INTO events (event_type, node_id, group_id, user_id, description, created_at)
       VALUES (?,?,?,?,?,?)`,
      [ev.type, nodeId, ev.group, adminId, ev.desc, ev.ts]
    );
  }

  // -------------------------------------------------------------------------
  // 9. Settings for admin (marks seeder_done = 1)
  // -------------------------------------------------------------------------
  run(
    `INSERT OR REPLACE INTO settings
      (user_id, cpu_threshold, ram_threshold, disk_threshold,
       heartbeat_interval, language, timezone, notifications_enabled, seeder_done)
     VALUES (?,90,85,90,30,'id','Asia/Jakarta',0,1)`,
    [adminId]
  );

  console.log('[Seeder] Done. Created admin user, 3 groups, 26 nodes, telemetry, and 25 events.');
}

// ---------------------------------------------------------------------------
// Allow running standalone: node backend/services/seeder.js
// ---------------------------------------------------------------------------
if (require.main === module) {
  const dbModule = require('../db');
  dbModule.initDb()
    .then(() => runSeeder(dbModule))
    .then(() => {
      // Do NOT call db.close() here — sql.js spawns a WASM Worker that triggers
      // a Windows libuv assertion (UV_HANDLE_CLOSING) on explicit close + exit.
      // The OS reclaims all memory when the process exits naturally.
    })
    .catch((err) => {
      console.error('[Seeder] Error:', err);
      process.exitCode = 1;
    });
}

module.exports = { runSeeder };

