'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { broadcast } = require('../routes/stream');

let activeSync = null;
let syncTimer = null;

function configuredCommand() {
  return process.env.MESHCENTRAL_MESHCTRL_PATH || process.env.MESHCENTRAL_CMD || null;
}

function loginSettings() {
  const url = process.env.MESHCTRL_URL || process.env.MESHCENTRAL_URL;
  const username = process.env.MESHCTRL_LOGINUSER || process.env.MESHCENTRAL_USER;
  const password = process.env.MESHCTRL_LOGINPASS || process.env.MESHCENTRAL_PASS;
  const keyFile = process.env.MESHCTRL_LOGIN_KEY_FILE;
  return { url, username, password, keyFile };
}

function isSyncConfigured() {
  const command = configuredCommand();
  const login = loginSettings();
  return Boolean(
    command && login.url && login.username &&
    (login.password || (login.keyFile && fs.existsSync(login.keyFile)))
  );
}

function meshCtrlEnvironment() {
  const env = Object.assign({}, process.env);
  const login = loginSettings();
  env.MESHCTRL_URL = String(login.url || '').replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  env.MESHCTRL_LOGINUSER = login.username || '';
  if (login.password) env.MESHCTRL_LOGINPASS = login.password;
  if (process.env.MESHCENTRAL_TOKEN) env.MESHCTRL_TOKEN = process.env.MESHCENTRAL_TOKEN;
  return env;
}

function runMeshCtrl(args) {
  const command = configuredCommand();
  if (!isSyncConfigured()) return Promise.reject(new Error('MeshCentral belum dikonfigurasi.'));
  const absoluteCommand = path.resolve(command);
  const runWithNode = path.isAbsolute(command) || command.includes('/') || command.includes('\\');
  const executable = runWithNode ? process.execPath : command;
  const executableArgs = runWithNode ? [absoluteCommand].concat(args) : args.slice();

  if (runWithNode && !fs.existsSync(absoluteCommand)) {
    return Promise.reject(new Error('File MeshCtrl tidak ditemukan. Periksa MESHCENTRAL_MESHCTRL_PATH.'));
  }
  if (process.env.MESHCENTRAL_DOMAIN) {
    executableArgs.push('--logindomain', process.env.MESHCENTRAL_DOMAIN);
  }
  if (process.env.MESHCTRL_LOGIN_KEY_FILE) {
    executableArgs.push('--loginkeyfile', process.env.MESHCTRL_LOGIN_KEY_FILE);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(executable, executableArgs, {
      cwd: runWithNode ? path.dirname(absoluteCommand) : process.cwd(),
      env: meshCtrlEnvironment(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const limit = 10 * 1024 * 1024;
    const timeoutMs = Math.max(5000, Number(process.env.MESHCENTRAL_COMMAND_TIMEOUT_MS) || 90000);
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = setTimeout(() => {
      child.kill();
      finish(new Error('MeshCentral command timed out.'));
    }, timeoutMs);

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result);
    }

    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      if (stdout.length > limit) {
        child.kill();
        finish(new Error('MeshCentral response exceeded the output limit.'));
      }
    });
    child.stderr.on('data', chunk => {
      if (stderr.length < 3000) stderr += chunk.toString().slice(0, 3000 - stderr.length);
    });
    child.on('error', () => finish(new Error('Gagal menjalankan MeshCtrl. Periksa konfigurasi command.')));
    child.on('close', code => {
      if (code !== 0) finish(new Error(stderr.trim().replace(/\s+/g, ' ').slice(0, 300) || 'MeshCtrl gagal.'));
      else finish(null, stdout);
    });
  });
}

function parseJson(output) {
  const text = String(output || '').trim();
  const starts = [text.indexOf('{'), text.indexOf('[')].filter(index => index >= 0);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  const candidates = [text];
  if (starts.length && end >= Math.min.apply(null, starts)) {
    candidates.push(text.slice(Math.min.apply(null, starts), end + 1));
  }
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch (error) { /* Try another JSON shape. */ }
  }
  const values = [];
  text.split(/\r?\n/).forEach(line => {
    try { values.push(JSON.parse(line)); } catch (error) { /* Ignore status text. */ }
  });
  if (values.length) return values;
  throw new Error('MeshCtrl tidak mengembalikan JSON yang valid.');
}

function readValue(object, names, predicate) {
  const keys = new Set(names.map(name => name.toLowerCase()));
  const accepts = predicate || (item => item != null);
  const queue = [object];
  const visited = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    for (const [key, item] of Object.entries(current)) {
      if (keys.has(key.toLowerCase()) && accepts(item)) return item;
    }
    Object.values(current).forEach(item => {
      if (item && typeof item === 'object') queue.push(item);
    });
  }
  return undefined;
}

function asText(input) {
  if (typeof input === 'string' && input.trim()) return input.trim();
  if (Array.isArray(input)) return input.map(asText).filter(Boolean).join(', ') || null;
  return null;
}

function meshNodeId(device) {
  const id = device.nodeid || device.nodeId || device._id || device.id;
  if (typeof id !== 'string') return null;
  return id.startsWith('node//') ? id.slice(6) : id;
}

function collectDevices(payload) {
  const result = [];
  const visited = new Set();
  function visit(item, groupName) {
    if (!item || typeof item !== 'object' || visited.has(item)) return;
    visited.add(item);
    if (Array.isArray(item)) {
      item.forEach(child => visit(child, groupName));
      return;
    }
    const id = meshNodeId(item);
    const name = item.name || item.hostname || item.host;
    const isDevice = id && typeof name === 'string' &&
      ['conn', 'icon', 'meshid', 'meshname', 'osdesc', 'hostname', 'nodeid', 'nodeId']
        .some(key => Object.prototype.hasOwnProperty.call(item, key));
    if (isDevice) {
      result.push(Object.assign({}, item, { __groupName: groupName }));
      return;
    }
    const nextGroup = item.meshname || item.groupname || item.groupName || groupName;
    Object.entries(item).forEach(([key, child]) => {
      visit(child, nextGroup || (Array.isArray(child) && key !== 'nodes' && key !== 'devices' ? key : null));
    });
  }
  visit(payload, null);
  return result;
}

function numberValue(input) {
  if (input == null || typeof input === 'object' || input === '') return null;
  const number = Number.parseFloat(input);
  return Number.isFinite(number) ? number : null;
}

function sizeMb(input) {
  const number = numberValue(input);
  if (!number || number < 0) return null;
  if (number >= 1024 * 1024) return Math.round(number / (1024 * 1024));
  if (number >= 1024) return Math.round(number / 1024);
  return Math.round(number);
}

function platformName(device) {
  const os = asText(readValue(device, ['os_platform', 'osplatform', 'platform', 'os_name', 'osname', 'osdesc', 'os']));
  const value = (os || '').toLowerCase();
  if (value.includes('android')) return 'android';
  if (value.includes('win')) return 'win32';
  if (value.includes('mac') || value.includes('darwin')) return 'darwin';
  if (value.includes('linux') || value.includes('ubuntu') || value.includes('debian')) return 'linux';
  return os || null;
}

function inventoryFrom(device) {
  const cpu = device.cpu;
  return {
    hostname: String(device.name || device.hostname || device.host || 'MeshCentral device').slice(0, 255),
    os_name: asText(readValue(device, ['os_name', 'osname', 'osdesc', 'osdescription', 'operatingsystem', 'os'])),
    os_platform: platformName(device),
    architecture: asText(readValue(device, ['architecture', 'arch', 'osarch'])),
    cpu_model: asText(readValue(device, ['cpu_model', 'cpumodel', 'processor', 'cpuname', 'model'])) || asText(typeof cpu === 'string' ? cpu : null),
    cpu_cores: numberValue(readValue(device, ['cpu_cores', 'cpucores', 'logicalcores', 'cores', 'corecount'])),
    cpu_clock: numberValue(readValue(device, ['cpu_clock', 'cpuclock', 'clock', 'speed'])),
    total_ram: sizeMb(readValue(device, ['total_ram', 'totalram', 'totalmem', 'memorytotal', 'physicalmemory'])),
    total_disk: sizeMb(readValue(device, ['total_disk', 'totaldisk', 'disktotal', 'totalstorage', 'totalspace'])),
    ip_address: asText(readValue(device, ['ip_address', 'ipaddress', 'ip'], item => typeof item === 'string' || Array.isArray(item))),
    mac_address: asText(readValue(device, ['mac_address', 'macaddress', 'mac'], item => typeof item === 'string' || Array.isArray(item))),
  };
}

function agentStatus(device) {
  const status = device.conn != null ? device.conn : (device.agentstatus || device.agent_status || device.connected);
  if (status === 1 || status === true || status === '1') return 'online';
  if (status === 0 || status === false || status === '0') return 'offline';
  if (typeof status === 'string') {
    const lower = status.toLowerCase();
    if (lower.includes('online') || lower.includes('connected')) return 'online';
    if (lower.includes('offline') || lower.includes('disconnected')) return 'offline';
  }
  return 'unknown';
}

function ensureGroup(name, userId) {
  const groupName = String(name || 'MeshCentral').trim().slice(0, 120) || 'MeshCentral';
  let group = db.get('SELECT id FROM groups WHERE name = ?', [groupName]);
  if (!group) {
    const inserted = db.run(
      'INSERT INTO groups (name, rights, user_id) VALUES (?, ?, ?)',
      [groupName, 'Partial Rights', userId]
    );
    group = { id: inserted.lastInsertRowid };
  }
  return { id: group.id, name: groupName };
}

function getWebUrl() {
  const configured = process.env.MESHCENTRAL_WEB_URL || process.env.MESHCENTRAL_URL;
  if (!configured) throw new Error('MESHCENTRAL_WEB_URL belum diatur.');
  const value = configured.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('URL MeshCentral harus HTTPS selain untuk localhost.');
  }
  return url;
}

function remoteSessionUrl(node, action) {
  if (!node.mesh_node_id) throw new Error('Perangkat belum terdaftar di server MeshCentral. Jalankan MeshSync terlebih dahulu.');
  const url = getWebUrl();
  url.searchParams.set('gotonode', node.mesh_node_id);
  if (action === 'desktop') url.searchParams.set('viewmode', '10');
  return url.toString();
}

function syncDevicesToDb(userId) {
  if (activeSync) return activeSync;
  activeSync = performSyncDevicesToDb(userId).finally(() => { activeSync = null; });
  return activeSync;
}

async function performSyncDevicesToDb(userId) {
  const output = await runMeshCtrl(['listdevices', '--json', '--details']);
  const devices = collectDevices(parseJson(output));
  const now = Math.floor(Date.now() / 1000);
  const summary = { total: devices.length, imported: 0, updated: 0, online: 0, offline: 0, unknown: 0 };

  for (const device of devices) {
    const nodeId = meshNodeId(device);
    if (!nodeId) continue;
    const inventory = inventoryFrom(device);
    const group = ensureGroup(device.meshname || device.groupname || device.groupName || device.__groupName, userId);
    const status = agentStatus(device);
    if (Object.prototype.hasOwnProperty.call(summary, status)) summary[status] += 1;
    let node = db.get('SELECT * FROM nodes WHERE mesh_node_id = ?', [nodeId]);

    if (!node) {
      let matching = db.all('SELECT * FROM nodes WHERE hostname = ?', [inventory.hostname]);
      if (matching.length !== 1 && inventory.ip_address) {
        matching = db.all('SELECT * FROM nodes WHERE ip_address = ?', [inventory.ip_address]);
      }
      if (matching.length === 1 && matching[0].source !== 'meshcentral') node = matching[0];
    }

    if (!node) {
      const lastSeen = status === 'online' ? now : now - 61;
      const inserted = db.run(
        'INSERT INTO nodes (group_id, hostname, os_name, os_platform, architecture, cpu_model, cpu_cores, cpu_clock, total_ram, total_disk, ip_address, mac_address, mesh_node_id, mesh_id, source, mesh_status, last_seen, status) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          group.id, inventory.hostname, inventory.os_name, inventory.os_platform, inventory.architecture,
          inventory.cpu_model, inventory.cpu_cores, inventory.cpu_clock, inventory.total_ram, inventory.total_disk,
          inventory.ip_address, inventory.mac_address, nodeId, String(device.meshid || device.meshId || ''),
          'meshcentral', status, lastSeen, status === 'online' ? 'online' : 'offline',
        ]
      );
      node = db.get('SELECT * FROM nodes WHERE id = ?', [inserted.lastInsertRowid]);
      summary.imported += 1;
    } else {
      db.run(
        "UPDATE nodes SET group_id = ?, hostname = ?, os_name = COALESCE(?, os_name), os_platform = COALESCE(?, os_platform), " +
        "architecture = COALESCE(?, architecture), cpu_model = COALESCE(?, cpu_model), cpu_cores = COALESCE(?, cpu_cores), " +
        "cpu_clock = COALESCE(?, cpu_clock), total_ram = COALESCE(?, total_ram), total_disk = COALESCE(?, total_disk), " +
        "ip_address = COALESCE(?, ip_address), mac_address = COALESCE(?, mac_address), mesh_node_id = ?, mesh_id = ?, source = 'meshcentral', mesh_status = ?, " +
        "last_seen = CASE WHEN ? = 'online' THEN ? ELSE last_seen END, status = CASE WHEN ? = 'online' THEN 'online' ELSE 'offline' END WHERE id = ?",
        [
          group.id, inventory.hostname, inventory.os_name, inventory.os_platform, inventory.architecture,
          inventory.cpu_model, inventory.cpu_cores, inventory.cpu_clock, inventory.total_ram, inventory.total_disk,
          inventory.ip_address, inventory.mac_address, nodeId, String(device.meshid || device.meshId || ''),
          status, now, status, status, node.id,
        ]
      );
      summary.updated += 1;
    }

    const previousStatus = node.mesh_status || 'unknown';
    if (previousStatus !== status && status !== 'unknown') {
      db.run(
        'INSERT INTO events (event_type, node_id, group_id, user_id, description, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          status === 'online' ? 'meshcentral_connected' : 'meshcentral_disconnected',
          node.id, group.id, userId, 'MeshCentral agent ' + status + ': ' + inventory.hostname, now,
        ]
      );
    }

    const fullNode = db.get(
      'SELECT n.*, g.name AS group_name FROM nodes n LEFT JOIN groups g ON n.group_id = g.id WHERE n.id = ?',
      [node.id]
    );
    fullNode.status = status === 'unknown'
      ? (fullNode.last_seen && now - fullNode.last_seen < 60 ? 'online' : 'offline')
      : status;
    if (broadcast) broadcast('node_update', fullNode);
  }

  return summary;
}

async function executeRemoteAction(node, action) {
  const supported = new Set(['terminal', 'desktop', 'files']);
  if (!supported.has(action)) throw new Error('Aksi remote tidak didukung.');
  const sessionUrl = remoteSessionUrl(node, action);
  const actionLabel = action === 'desktop' ? 'desktop' : action === 'files' ? 'file manager' : 'terminal';
  return {
    sessionUrl,
    message: 'Perangkat dibuka di MeshCentral. Pilih tab ' + actionLabel + ' setelah login jika belum terbuka otomatis.',
  };
}

function startBackgroundSync(userId) {
  if (!isSyncConfigured() || syncTimer) return false;
  const seconds = Math.min(3600, Math.max(30, Number(process.env.MESHCENTRAL_SYNC_INTERVAL_SECONDS) || 60));
  const admin = db.get("SELECT id FROM users WHERE email = 'admin@eitss.local'");
  const ownerId = userId || (admin && admin.id) || null;
  const sync = () => syncDevicesToDb(ownerId).catch(error => {
    console.error('[MeshCentral] Background sync failed: ' + error.message);
  });
  sync();
  syncTimer = setInterval(sync, seconds * 1000);
  syncTimer.unref();
  return true;
}

module.exports = {
  collectDevices,
  executeRemoteAction,
  inventoryFrom,
  isSyncConfigured,
  remoteSessionUrl,
  startBackgroundSync,
  syncDevicesToDb,
};