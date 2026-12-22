'use strict';

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB_PATH = path.join(__dirname, 'data', 'database.sqlite');

/** @type {import('sql.js').Database} */
let db = null;

// ---------------------------------------------------------------------------
// Schema DDL
// ---------------------------------------------------------------------------
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT 'Asisten1',
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'viewer',
  theme TEXT DEFAULT 'light',
  created_at INTEGER DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_value TEXT UNIQUE NOT NULL,
  label TEXT,
  user_id INTEGER,
  is_active INTEGER DEFAULT 1,
  created_at INTEGER DEFAULT (strftime('%s','now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  rights TEXT DEFAULT 'Partial Rights',
  user_id INTEGER,
  created_at INTEGER DEFAULT (strftime('%s','now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER,
  hostname TEXT NOT NULL,
  os_name TEXT,
  os_platform TEXT,
  architecture TEXT,
  cpu_model TEXT,
  cpu_cores INTEGER,
  cpu_clock REAL,
  total_ram INTEGER,
  total_disk INTEGER,
  ip_address TEXT,
  mac_address TEXT,
  details TEXT,
  api_key_id INTEGER,
  last_seen INTEGER,
  status TEXT DEFAULT 'offline',
  mesh_status TEXT,
  created_at INTEGER DEFAULT (strftime('%s','now')),
  FOREIGN KEY (group_id) REFERENCES groups(id),
  FOREIGN KEY (api_key_id) REFERENCES api_keys(id)
);

CREATE TABLE IF NOT EXISTS telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id INTEGER NOT NULL,
  cpu_percent REAL,
  ram_percent REAL,
  disk_percent REAL,
  battery_percent REAL,
  uptime INTEGER,
  recorded_at INTEGER DEFAULT (strftime('%s','now')),
  FOREIGN KEY (node_id) REFERENCES nodes(id)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  node_id INTEGER,
  group_id INTEGER,
  user_id INTEGER,
  description TEXT NOT NULL,
  created_at INTEGER DEFAULT (strftime('%s','now')),
  FOREIGN KEY (node_id) REFERENCES nodes(id),
  FOREIGN KEY (group_id) REFERENCES groups(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER UNIQUE,
  cpu_threshold INTEGER DEFAULT 90,
  ram_threshold INTEGER DEFAULT 85,
  disk_threshold INTEGER DEFAULT 90,
  heartbeat_interval INTEGER DEFAULT 30,
  language TEXT DEFAULT 'id',
  timezone TEXT DEFAULT 'Asia/Jakarta',
  notifications_enabled INTEGER DEFAULT 0,
  seeder_done INTEGER DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id)
);
`;

// ---------------------------------------------------------------------------
// Persistence helper
// ---------------------------------------------------------------------------
function persist() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Initialise the database: load from file if exists, create new if not.
 * Run schema DDL.  Must be called (and awaited) before any other function.
 */
async function initDb() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  // Create tables
  db.exec(SCHEMA);
  const userColumns = db.exec('PRAGMA table_info(users)')[0].values.map(row => row[1]);
  if (!userColumns.includes('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer'");
  db.exec("UPDATE users SET role = 'admin' WHERE email = 'admin@eitss.local'");

  // Ensure MeshCentral integration columns exist on nodes
  const colsRes = db.exec('PRAGMA table_info(nodes)');
  const existingCols = new Set((colsRes[0]?.values || []).map((r) => r[1]));
  if (!existingCols.has('mesh_status')) db.exec('ALTER TABLE nodes ADD COLUMN mesh_status TEXT');
  if (!existingCols.has('mesh_node_id')) {
    db.exec('ALTER TABLE nodes ADD COLUMN mesh_node_id TEXT');
  }
  if (!existingCols.has('mesh_id')) {
    db.exec('ALTER TABLE nodes ADD COLUMN mesh_id TEXT');
  }
  if (!existingCols.has('source')) {
    db.exec("ALTER TABLE nodes ADD COLUMN source TEXT DEFAULT 'agent'");
  }
  if (!existingCols.has('details')) {
    db.exec('ALTER TABLE nodes ADD COLUMN details TEXT');
  }

  persist();

  return db;
}

/**
 * Execute a DML statement (INSERT / UPDATE / DELETE).
 * @param {string} sql
 * @param {any[]} params
 * @returns {{ lastInsertRowid: number, changes: number }}
 */
function run(sql, params = []) {
  if (!db) throw new Error('Database not initialised. Call initDb() first.');
  const stmt = db.prepare(sql);
  stmt.run(params);
  stmt.free();
  persist();
  return {
    lastInsertRowid: db.exec('SELECT last_insert_rowid() AS id')[0]?.values[0][0] ?? null,
    changes: db.exec('SELECT changes() AS n')[0]?.values[0][0] ?? 0,
  };
}

/**
 * Fetch a single row.
 * @param {string} sql
 * @param {any[]} params
 * @returns {object|undefined}
 */
function get(sql, params = []) {
  if (!db) throw new Error('Database not initialised. Call initDb() first.');
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  }
  stmt.free();
  return undefined;
}

/**
 * Fetch all matching rows.
 * @param {string} sql
 * @param {any[]} params
 * @returns {object[]}
 */
function all(sql, params = []) {
  if (!db) throw new Error('Database not initialised. Call initDb() first.');
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

/**
 * Close the database and release memory.
 */
function close() {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * Expose the raw sql.js database instance (needed by seeder / tests).
 */
function getDb() {
  return db;
}

module.exports = { initDb, run, get, all, close, getDb };
