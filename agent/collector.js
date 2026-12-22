'use strict';

const os = require('os');
const dns = require('dns');
const { execFile } = require('child_process');
const si = require('systeminformation');

async function safe(fn, fallback = null) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function toMb(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  return Math.round(bytes / (1024 * 1024));
}

function isUsableIpv4(ip) {
  return !!ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && !ip.startsWith('127.') && ip !== '0.0.0.0';
}

async function getWorkgroup() {
  if (process.platform !== 'win32') {
    return process.env.USERDOMAIN || null;
  }
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        '$cs=Get-CimInstance Win32_ComputerSystem; if($cs.PartOfDomain){$cs.Domain}else{$cs.Workgroup}',
      ],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) { resolve(process.env.USERDOMAIN || null); return; }
        const value = String(stdout || '').trim();
        resolve(value || process.env.USERDOMAIN || null);
      }
    );
  });
}

/**
 * Collect static hardware/OS inventory for this device.
 */
async function collectInventory() {
  const osInfo = await safe(() => si.osInfo(), {});
  const systemInfo = await safe(() => si.system(), {});
  const biosInfo = await safe(() => si.bios(), {});
  const baseboardInfo = await safe(() => si.baseboard(), {});
  const cpu = await safe(() => si.cpu(), {});
  const graphics = await safe(() => si.graphics(), {});
  const mem = await safe(() => si.mem(), {});
  const memLayout = await safe(() => si.memLayout(), []);
  const diskLayout = await safe(() => si.diskLayout(), []);
  const fsSize = await safe(() => si.fsSize(), []);
  const networkInterfaces = await safe(() => si.networkInterfaces(), []);
  const defaultIface = await safe(() => si.networkInterfaceDefault(), null);
  const gateway = await safe(() => si.networkGatewayDefault(), null);
  const timeInfo = await safe(() => si.time(), null);
  const workgroup = await safe(() => getWorkgroup(), null);

  let dnsServers = [];
  try {
    dnsServers = dns.getServers().filter((s) => s && !s.includes(':') && !s.startsWith('127.'));
  } catch {
    dnsServers = [];
  }

  const interfaces = (Array.isArray(networkInterfaces) ? networkInterfaces : [])
    .filter((n) => n && !n.internal && isUsableIpv4(n.ip4))
    .map((n) => {
      const isDefault = !!n.default || (defaultIface && n.iface === defaultIface);
      return {
        iface: n.iface || n.ifaceName || 'Network',
        name: n.ifaceName || n.iface || 'Network',
        type: n.type || null,
        default: isDefault,
        ip4: n.ip4 || null,
        ip4_subnet: n.ip4subnet || null,
        ip6: n.ip6 && !/^fe80:/i.test(n.ip6) ? n.ip6 : null,
        mac: n.mac || null,
        gateway: isDefault ? (gateway || null) : null,
        dns: isDefault ? dnsServers : [],
      };
    });

  const primaryNet = interfaces.find((n) => n.default) || interfaces[0] || null;
  const ipAddress = primaryNet ? primaryNet.ip4 : null;
  const macAddress = primaryNet ? primaryNet.mac : null;

  const nowSec = Math.floor(Date.now() / 1000);
  const uptimeSec = timeInfo && typeof timeInfo.uptime === 'number'
    ? Math.floor(timeInfo.uptime)
    : Math.floor(os.uptime());
  const bootTime = nowSec - uptimeSec;

  const cpuClock = typeof cpu.speed === 'number' && cpu.speed > 0 ? cpu.speed : null;
  const cpuCores = cpu.cores || cpu.physicalCores || (os.cpus() ? os.cpus().length : null);
  const totalRamMb = toMb(mem && mem.total);

  const memoryModules = (Array.isArray(memLayout) ? memLayout : [])
    .filter((m) => m && typeof m.size === 'number' && m.size > 0)
    .map((m, i) => ({
      bank: m.bank || ('BANK ' + i),
      size_mb: toMb(m.size),
      speed_mhz: m.clockSpeed || m.speed || null,
      type: m.type || null,
      manufacturer: m.manufacturer || null,
      part_number: m.partNum || null,
      form_factor: m.formFactor || null,
    }));

  const gpus = ((graphics && graphics.controllers) || [])
    .filter(Boolean)
    .map((g) => ({
      vendor: g.vendor || null,
      model: g.model || null,
      vram_mb: typeof g.vram === 'number' && g.vram > 0 ? g.vram : null,
      bus: g.bus || null,
      vram_dynamic: !!g.vramDynamic,
    }));

  const drives = (Array.isArray(diskLayout) ? diskLayout : [])
    .filter((d) => d && (d.size || d.name || d.device))
    .map((d) => ({
      device: d.device || null,
      name: d.name || d.device || 'Disk',
      type: d.type || null,
      interface_type: d.interfaceType || null,
      size_mb: toMb(d.size),
      vendor: d.vendor || null,
      serial: d.serialNum || null,
      firmware: d.firmwareRevision || null,
      smart_status: d.smartStatus || null,
    }));

  const volumes = (Array.isArray(fsSize) ? fsSize : [])
    .filter((f) => f && (f.fs || f.mount))
    .map((f) => ({
      fs: f.fs || f.mount || null,
      mount: f.mount || f.fs || null,
      type: f.type || null,
      size_mb: toMb(f.size),
      used_mb: toMb(f.used),
      free_mb: toMb(f.available),
      use_percent: typeof f.use === 'number' ? Number(f.use.toFixed(1)) : null,
    }));

  const diskSum = drives.reduce((acc, d) => acc + (d.size_mb || 0), 0);
  const volumeSum = volumes.reduce((acc, v) => acc + (v.size_mb || 0), 0);
  const totalDiskMb = diskSum > 0 ? diskSum : (volumeSum > 0 ? volumeSum : null);
  const storageTotalMb = totalDiskMb || null;

  const hostname = osInfo.hostname || os.hostname() || 'UNKNOWN-HOST';
  const osName = osInfo.distro ? `${osInfo.distro} ${osInfo.release || ''}`.trim() : os.type();
  const platform = os.platform();
  const architecture = osInfo.arch || os.arch();
  const biosMode = typeof osInfo.uefi === 'boolean' ? (osInfo.uefi ? 'UEFI' : 'Legacy BIOS') : null;

  return {
    hostname,
    os_name: osName,
    os_platform: platform,
    architecture,
    cpu_model: cpu.brand || cpu.manufacturer || null,
    cpu_cores: cpuCores,
    cpu_clock: cpuClock,
    total_ram: totalRamMb,
    total_disk: totalDiskMb,
    ip_address: ipAddress,
    mac_address: macAddress,
    details: {
      os: {
        name: osInfo.distro || os.type(),
        version: osInfo.release || os.release() || null,
        build: osInfo.build || null,
        architecture,
        platform: osInfo.platform || platform,
        hostname,
        boot_time: bootTime,
        workgroup,
        kernel: osInfo.kernel || os.release() || null,
      },
      network: {
        gateway: gateway || null,
        dns: dnsServers,
        primary: primaryNet
          ? { iface: primaryNet.iface, name: primaryNet.name, ip4: primaryNet.ip4, mac: primaryNet.mac }
          : null,
        interfaces,
      },
      bios: {
        vendor: biosInfo.vendor || null,
        version: biosInfo.version || null,
        release_date: biosInfo.releaseDate || null,
        mode: biosMode,
      },
      motherboard: {
        manufacturer: baseboardInfo.manufacturer || systemInfo.manufacturer || null,
        model: baseboardInfo.model || systemInfo.model || null,
        version: baseboardInfo.version || null,
        serial: baseboardInfo.serial || null,
      },
      cpu: {
        manufacturer: cpu.manufacturer || null,
        model: cpu.brand || cpu.manufacturer || null,
        cores: cpu.cores || null,
        physical_cores: cpu.physicalCores || null,
        clock_ghz: cpuClock,
        socket: cpu.socket || null,
        cache_l2_kb: cpu.cache && cpu.cache.l2 ? Math.round(cpu.cache.l2 / 1024) : null,
        cache_l3_kb: cpu.cache && cpu.cache.l3 ? Math.round(cpu.cache.l3 / 1024) : null,
      },
      gpu: gpus,
      memory: {
        total_mb: totalRamMb,
        modules: memoryModules,
      },
      storage: {
        total_mb: storageTotalMb,
        drives,
        volumes,
      },
    },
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
