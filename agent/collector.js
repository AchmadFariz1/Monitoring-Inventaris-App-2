'use strict';

const os = require('os');
const si = require('systeminformation');

async function safe(fn, fallback = null) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * Collect static hardware/OS inventory for this device.
 */
async function collectInventory() {
  const osInfo = await safe(() => si.osInfo(), {});
  const cpu = await safe(() => si.cpu(), {});
  const mem = await safe(() => si.mem(), {});
  const disks = await safe(() => si.fsSize(), []);
  const nets = await safe(() => si.networkInterfaces(), []);

  let ipAddress = null;
  let macAddress = null;

  if (Array.isArray(nets)) {
    const primary = nets.find((n) => !n.internal && n.ip4) || nets.find((n) => !n.internal) || nets[0];
    if (primary) {
      ipAddress = primary.ip4 || null;
      macAddress = primary.mac || null;
    }
  }

  let totalDiskMb = null;
  if (Array.isArray(disks) && disks.length > 0) {
    const totalBytes = disks.reduce((acc, d) => acc + (d.size || 0), 0);
    totalDiskMb = Math.round(totalBytes / (1024 * 1024));
  }

  const totalRamMb = mem && mem.total ? Math.round(mem.total / (1024 * 1024)) : null;

  return {
    hostname: osInfo.hostname || os.hostname() || 'UNKNOWN-HOST',
    os_name: osInfo.distro ? `${osInfo.distro} ${osInfo.release || ''}`.trim() : os.type(),
    os_platform: osInfo.platform || os.platform(),
    architecture: osInfo.arch || os.arch(),
    cpu_model: cpu.brand || cpu.manufacturer || null,
    cpu_cores: cpu.cores || (os.cpus() ? os.cpus().length : null),
    cpu_clock: cpu.speed || null,
    total_ram: totalRamMb,
    total_disk: totalDiskMb,
    ip_address: ipAddress,
    mac_address: macAddress,
  };
}

/**
 * Collect live telemetry metrics (CPU%, RAM%, Disk%, Battery%, Uptime).
 */
async function collectTelemetry() {
  const load = await safe(() => si.currentLoad(), null);
  const mem = await safe(() => si.mem(), null);
  const disks = await safe(() => si.fsSize(), []);
  const battery = await safe(() => si.battery(), null);
  const timeInfo = await safe(() => si.time(), null);

  const cpuPercent = load && typeof load.currentLoad === 'number'
    ? Number(load.currentLoad.toFixed(1))
    : null;

  let ramPercent = null;
  if (mem && mem.total > 0) {
    const used = mem.active ?? mem.used ?? 0;
    ramPercent = Number(((used / mem.total) * 100).toFixed(1));
  }

  let diskPercent = null;
  if (Array.isArray(disks) && disks.length > 0) {
    const totalSize = disks.reduce((acc, d) => acc + (d.size || 0), 0);
    const totalUsed = disks.reduce((acc, d) => acc + (d.used || 0), 0);
    if (totalSize > 0) {
      diskPercent = Number(((totalUsed / totalSize) * 100).toFixed(1));
    }
  }

  const batteryPercent = battery && battery.hasBattery && typeof battery.percent === 'number'
    ? Number(battery.percent.toFixed(1))
    : null;

  const uptime = timeInfo && typeof timeInfo.uptime === 'number'
    ? Math.floor(timeInfo.uptime)
    : Math.floor(os.uptime());

  return {
    cpu_percent: cpuPercent,
    ram_percent: ramPercent,
    disk_percent: diskPercent,
    battery_percent: batteryPercent,
    uptime,
    recorded_at: Math.floor(Date.now() / 1000),
  };
}

module.exports = { collectInventory, collectTelemetry };
