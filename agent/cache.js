'use strict';

const fs = require('fs');
const path = require('path');

const CACHE_FILE = path.join(__dirname, 'cache.json');
const MAX_CACHE_ENTRIES = 1000;

function readCache() {
  if (!fs.existsSync(CACHE_FILE)) return [];
  try {
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[Cache] Failed to read cache.json, resetting:', err.message);
    return [];
  }
}

function writeCache(items) {
  fs.writeFileSync(CACHE_FILE, JSON.stringify(items, null, 2), 'utf8');
}

function push(payload) {
  const items = readCache();
  items.push(payload);
  while (items.length > MAX_CACHE_ENTRIES) {
    items.shift();
  }
  writeCache(items);
}

function getAll() {
  return readCache();
}

function removeFirst(n) {
  if (n <= 0) return;
  const items = readCache();
  items.splice(0, n);
  writeCache(items);
}

module.exports = { push, getAll, removeFirst };
