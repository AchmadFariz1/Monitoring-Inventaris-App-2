'use strict';

const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const ROOT_DIR = __dirname;
const children = [];
let shuttingDown = false;

function spawnService(name, scriptPath) {
  const child = spawn(process.execPath, [scriptPath], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });

  child.stdout.on('data', (chunk) => {
    const lines = chunk.toString().split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      console.log(`[${name}] ${line}`);
    }
  });

  child.stderr.on('data', (chunk) => {
    const lines = chunk.toString().split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      console.error(`[${name}:ERR] ${line}`);
    }
  });

  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      console.log(`[${name}] exited (code=${code}, signal=${signal})`);
    }
  });

  children.push(child);
  return child;
}

function waitForBackend(retries = 30, delayMs = 500) {
  const healthUrl = (process.env.BACKEND_HEALTH_URL || 'http://localhost:3000/api/health');
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const check = () => {
      attempts++;
      const req = http.get(healthUrl, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else if (attempts < retries) {
          setTimeout(check, delayMs);
        } else {
          reject(new Error(`Backend returned status ${res.statusCode}`));
        }
      });
      req.on('error', () => {
        if (attempts < retries) {
          setTimeout(check, delayMs);
        } else {
          reject(new Error('Backend failed to start within timeout'));
        }
      });
    };
    check();
  });
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[Launcher] Shutting down all services...');
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function main() {
  console.log('[Launcher] Starting EITSS Backend Server...');
  spawnService('Backend', path.join(ROOT_DIR, 'backend', 'server.js'));

  try {
    await waitForBackend();
    const lans = [];
    const ifaces = require('os').networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      for (const iface of ifaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address) lans.push(iface.address);
      }
    }
    const lanUrls = lans.map(ip => `http://${ip}:3000`).join(', ') || 'http://localhost:3000';
    console.log('[Launcher] Dashboard ready at: http://0.0.0.0:3000');
    console.log('[Launcher] Akses LAN (PC lain): ' + lanUrls);
    console.log('[Launcher] Starting EITSS Node.js Agent...');
    spawnService('Agent', path.join(ROOT_DIR, 'agent', 'agent.js'));
  } catch (err) {
    console.error('[Launcher] Error waiting for backend:', err.message);
    shutdown();
  }
}

main();
