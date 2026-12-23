'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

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
loadEnvFile(path.join(__dirname, 'backend', '.env'));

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
  if (args.prefix) {
    const count = Math.max(1, parseInt(args.count || '21', 10) || 21);
    const prefix = args.prefix;
    const start = Math.max(1, parseInt(args.start || '1', 10) || 1);
    const list = [];
    for (let i = 0; i < count; i++) list.push(`${prefix}${pad2(start + i)}`);
    return list;
  }
  // Default: semua node yang butuh simulasi agar tampil online + punya spek.
  const list = [];
  for (let i = 1; i <= 3; i++) list.push(`ANDROID-${pad2(i)}`);
  for (let i = 1; i <= 20; i++) list.push(`404-${pad2(i)}`);
  list.push('lab-04-MS-7D45');
  for (let i = 1; i <= 2; i++) list.push(`SERVER-${pad2(i)}`);
  // --count masih didukung untuk kasus khusus (dipakai hanya bila > 26 / eksplisit).
  const count = parseInt(args.count || '0', 10) || 0;
  if (count > list.length) {
    for (let i = list.length + 1; i <= count; i++) list.push(`404-${pad2(i)}`);
  }
  return list;
}

function randRange(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

const OS_PROFILES = [
  { name: 'Windows 11 Pro', version: '24H2', build: '26100.2605', kernel: '10.0.26100', platform: 'Windows', os_platform: 'win32', workgroup: 'LAB404', file_system: 'NTFS' },
  { name: 'Windows 11 Pro', version: '23H2', build: '22631.4169', kernel: '10.0.22631', platform: 'Windows', os_platform: 'win32', workgroup: 'LAB404', file_system: 'NTFS' },
  { name: 'Windows 11 Education', version: '23H2', build: '22631.4037', kernel: '10.0.22631', platform: 'Windows', os_platform: 'win32', workgroup: 'LAB404', file_system: 'NTFS' },
  { name: 'Windows 10 Pro', version: '22H2', build: '19045.4894', kernel: '10.0.19045', platform: 'Windows', os_platform: 'win32', workgroup: 'LAB404', file_system: 'NTFS' },
  { name: 'Windows 10 Pro', version: '21H2', build: '19044.3086', kernel: '10.0.19044', platform: 'Windows', os_platform: 'win32', workgroup: 'LAB404', file_system: 'NTFS' },
  { name: 'Ubuntu 22.04.5 LTS', version: '22.04', build: '6.8.0-45-generic', kernel: 'Linux 6.8.0-45-generic', platform: 'Linux', os_platform: 'linux', workgroup: 'lab404.local', file_system: 'ext4' },
  { name: 'Ubuntu 24.04.1 LTS', version: '24.04', build: '6.8.0-47-generic', kernel: 'Linux 6.8.0-47-generic', platform: 'Linux', os_platform: 'linux', workgroup: 'lab404.local', file_system: 'ext4' },
];

const CPU_PROFILES = [
  { manufacturer: 'Intel', model: 'Intel Core i3-12100F', cores: 8, physical_cores: 4, clock_ghz: 3.3, socket: 'LGA1700', cache_l2_kb: 5120, cache_l3_kb: 12288 },
  { manufacturer: 'Intel', model: 'Intel Core i3-13100F', cores: 8, physical_cores: 4, clock_ghz: 3.4, socket: 'LGA1700', cache_l2_kb: 5120, cache_l3_kb: 12288 },
  { manufacturer: 'Intel', model: 'Intel Core i5-10400F', cores: 12, physical_cores: 6, clock_ghz: 2.9, socket: 'LGA1200', cache_l2_kb: 1536, cache_l3_kb: 12288 },
  { manufacturer: 'Intel', model: 'Intel Core i5-11400F', cores: 12, physical_cores: 6, clock_ghz: 2.6, socket: 'LGA1200', cache_l2_kb: 3072, cache_l3_kb: 12288 },
  { manufacturer: 'Intel', model: 'Intel Core i5-12400F', cores: 12, physical_cores: 6, clock_ghz: 2.5, socket: 'LGA1700', cache_l2_kb: 7680, cache_l3_kb: 18432 },
  { manufacturer: 'Intel', model: 'Intel Core i5-12500', cores: 12, physical_cores: 6, clock_ghz: 3.0, socket: 'LGA1700', cache_l2_kb: 7680, cache_l3_kb: 18432 },
  { manufacturer: 'Intel', model: 'Intel Core i5-13400F', cores: 16, physical_cores: 10, clock_ghz: 2.5, socket: 'LGA1700', cache_l2_kb: 9728, cache_l3_kb: 20480 },
  { manufacturer: 'Intel', model: 'Intel Core i5-13500', cores: 20, physical_cores: 14, clock_ghz: 2.5, socket: 'LGA1700', cache_l2_kb: 11776, cache_l3_kb: 24576 },
  { manufacturer: 'Intel', model: 'Intel Core i5-14400F', cores: 16, physical_cores: 10, clock_ghz: 2.5, socket: 'LGA1700', cache_l2_kb: 9728, cache_l3_kb: 20480 },
  { manufacturer: 'Intel', model: 'Intel Core i7-10700F', cores: 16, physical_cores: 8, clock_ghz: 2.9, socket: 'LGA1200', cache_l2_kb: 2048, cache_l3_kb: 16384 },
  { manufacturer: 'Intel', model: 'Intel Core i7-11700F', cores: 16, physical_cores: 8, clock_ghz: 2.5, socket: 'LGA1200', cache_l2_kb: 4096, cache_l3_kb: 16384 },
  { manufacturer: 'Intel', model: 'Intel Core i7-12700K', cores: 20, physical_cores: 12, clock_ghz: 3.6, socket: 'LGA1700', cache_l2_kb: 12288, cache_l3_kb: 25600 },
  { manufacturer: 'Intel', model: 'Intel Core i7-13700F', cores: 24, physical_cores: 16, clock_ghz: 2.1, socket: 'LGA1700', cache_l2_kb: 24576, cache_l3_kb: 30720 },
  { manufacturer: 'Intel', model: 'Intel Core i7-14700F', cores: 28, physical_cores: 20, clock_ghz: 2.1, socket: 'LGA1700', cache_l2_kb: 28672, cache_l3_kb: 33792 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 3 4100', cores: 8, physical_cores: 4, clock_ghz: 3.8, socket: 'AM4', cache_l2_kb: 2048, cache_l3_kb: 4096 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 5 3600', cores: 12, physical_cores: 6, clock_ghz: 3.6, socket: 'AM4', cache_l2_kb: 3072, cache_l3_kb: 32768 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 5 5500', cores: 12, physical_cores: 6, clock_ghz: 3.6, socket: 'AM4', cache_l2_kb: 3072, cache_l3_kb: 16384 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 5 5600G', cores: 12, physical_cores: 6, clock_ghz: 3.9, socket: 'AM4', cache_l2_kb: 3072, cache_l3_kb: 16384 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 5 7600', cores: 12, physical_cores: 6, clock_ghz: 3.8, socket: 'AM5', cache_l2_kb: 6144, cache_l3_kb: 32768 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 7 5700G', cores: 16, physical_cores: 8, clock_ghz: 3.8, socket: 'AM4', cache_l2_kb: 4096, cache_l3_kb: 16384 },
  { manufacturer: 'AMD', model: 'AMD Ryzen 7 7700', cores: 16, physical_cores: 8, clock_ghz: 3.8, socket: 'AM5', cache_l2_kb: 8192, cache_l3_kb: 32768 },
];

const GPU_PROFILES = [
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce GTX 1650', vram_mb: 4096, bus: 'PCIe 3.0 x16', vram_dynamic: false },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce GTX 1660 SUPER', vram_mb: 6144, bus: 'PCIe 3.0 x16', vram_dynamic: false },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3050', vram_mb: 8192, bus: 'PCIe 4.0 x8', vram_dynamic: false },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3060', vram_mb: 12288, bus: 'PCIe 4.0 x16', vram_dynamic: false },
  { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 4060', vram_mb: 8192, bus: 'PCIe 4.0 x8', vram_dynamic: false },
  { vendor: 'AMD', model: 'AMD Radeon RX 6400', vram_mb: 4096, bus: 'PCIe 4.0 x4', vram_dynamic: false },
  { vendor: 'AMD', model: 'AMD Radeon RX 6600', vram_mb: 8192, bus: 'PCIe 4.0 x8', vram_dynamic: false },
  { vendor: 'AMD', model: 'AMD Radeon Vega 7 Graphics', vram_mb: 2048, bus: 'Integrated', vram_dynamic: true },
  { vendor: 'Intel', model: 'Intel UHD Graphics 730', vram_mb: 1024, bus: 'Integrated', vram_dynamic: true },
  { vendor: 'Intel', model: 'Intel UHD Graphics 770', vram_mb: 1024, bus: 'Integrated', vram_dynamic: true },
  { vendor: 'Intel', model: 'Intel Arc A380', vram_mb: 6144, bus: 'PCIe 4.0 x8', vram_dynamic: false },
];

const MEMORY_KITS = [
  { total_mb: 8192, modules: [
    { size_mb: 4096, speed_mhz: 2666, type: 'DDR4', manufacturer: 'Kingston', part_number: 'KVR26N19S6/4' },
    { size_mb: 4096, speed_mhz: 2666, type: 'DDR4', manufacturer: 'Kingston', part_number: 'KVR26N19S6/4' },
  ] },
  { total_mb: 16384, modules: [
    { size_mb: 8192, speed_mhz: 3200, type: 'DDR4', manufacturer: 'Corsair', part_number: 'CMK16GX4M2E3200C16' },
    { size_mb: 8192, speed_mhz: 3200, type: 'DDR4', manufacturer: 'Corsair', part_number: 'CMK16GX4M2E3200C16' },
  ] },
  { total_mb: 16384, modules: [
    { size_mb: 8192, speed_mhz: 4800, type: 'DDR5', manufacturer: 'Crucial', part_number: 'CT8G48C40U5' },
    { size_mb: 8192, speed_mhz: 4800, type: 'DDR5', manufacturer: 'Crucial', part_number: 'CT8G48C40U5' },
  ] },
  { total_mb: 32768, modules: [
    { size_mb: 16384, speed_mhz: 5600, type: 'DDR5', manufacturer: 'G.Skill', part_number: 'F5-5600J3636C16GX2-RS5K' },
    { size_mb: 16384, speed_mhz: 5600, type: 'DDR5', manufacturer: 'G.Skill', part_number: 'F5-5600J3636C16GX2-RS5K' },
  ] },
  { total_mb: 8192, modules: [
    { size_mb: 8192, speed_mhz: 3200, type: 'DDR4', manufacturer: 'ADATA', part_number: 'AD4U32008G22-SGN' },
  ] },
  { total_mb: 16384, modules: [
    { size_mb: 16384, speed_mhz: 3200, type: 'DDR4', manufacturer: 'Kingston', part_number: 'KF432C16BB/16' },
  ] },
  { total_mb: 8192, modules: [
    { size_mb: 4096, speed_mhz: 3200, type: 'DDR4', manufacturer: 'TeamGroup', part_number: 'TLZGD48G3200HC16CDC01' },
    { size_mb: 4096, speed_mhz: 3200, type: 'DDR4', manufacturer: 'TeamGroup', part_number: 'TLZGD48G3200HC16CDC01' },
  ] },
  { total_mb: 32768, modules: [
    { size_mb: 16384, speed_mhz: 3200, type: 'DDR4', manufacturer: 'Corsair', part_number: 'CMK32GX4M2E3200C16' },
    { size_mb: 16384, speed_mhz: 3200, type: 'DDR4', manufacturer: 'Corsair', part_number: 'CMK32GX4M2E3200C16' },
  ] },
  { total_mb: 16384, modules: [
    { size_mb: 8192, speed_mhz: 6000, type: 'DDR5', manufacturer: 'G.Skill', part_number: 'F5-6000J3038F16GX2-TZ5N' },
    { size_mb: 8192, speed_mhz: 6000, type: 'DDR5', manufacturer: 'G.Skill', part_number: 'F5-6000J3038F16GX2-TZ5N' },
  ] },
  { total_mb: 32768, modules: [
    { size_mb: 16384, speed_mhz: 4800, type: 'DDR5', manufacturer: 'Kingston', part_number: 'KVR48U40BS8-16' },
    { size_mb: 16384, speed_mhz: 4800, type: 'DDR5', manufacturer: 'Kingston', part_number: 'KVR48U40BS8-16' },
  ] },
];

const STORAGE_DRIVES = [
  { name: 'Samsung SSD 980 PRO 500GB', type: 'NVMe SSD', interface_type: 'PCIe 4.0 x4', size_mb: 476940, vendor: 'Samsung', firmware: '5B2QGXA7' },
  { name: 'WD_BLACK SN850X 1000GB', type: 'NVMe SSD', interface_type: 'PCIe 4.0 x4', size_mb: 953869, vendor: 'Western Digital', firmware: '620311WD' },
  { name: 'Kingston A400 240GB', type: 'SSD', interface_type: 'SATA III', size_mb: 238475, vendor: 'Kingston', firmware: 'SBFKB1D1' },
  { name: 'Crucial MX500 500GB', type: 'SSD', interface_type: 'SATA III', size_mb: 476940, vendor: 'Crucial', firmware: 'M3CR045' },
  { name: 'Samsung SSD 870 EVO 1TB', type: 'SSD', interface_type: 'SATA III', size_mb: 953869, vendor: 'Samsung', firmware: 'SVT02B6Q' },
  { name: 'Seagate FireCuda 530 2TB', type: 'NVMe SSD', interface_type: 'PCIe 4.0 x4', size_mb: 1907729, vendor: 'Seagate', firmware: 'SU6SM005' },
  { name: 'Seagate BarraCuda 1TB', type: 'HDD', interface_type: 'SATA III', size_mb: 953869, vendor: 'Seagate', firmware: 'SC60' },
  { name: 'Toshiba P300 2TB', type: 'HDD', interface_type: 'SATA III', size_mb: 1907729, vendor: 'Toshiba', firmware: 'JT2OA000' },
  { name: 'ADATA Legend 710 512GB', type: 'NVMe SSD', interface_type: 'PCIe 3.0 x4', size_mb: 476940, vendor: 'ADATA', firmware: 'SN07917' },
  { name: 'SK hynix Gold P31 1TB', type: 'NVMe SSD', interface_type: 'PCIe 3.0 x4', size_mb: 953869, vendor: 'SK hynix', firmware: '41060C20' },
  { name: 'Western Digital Blue 4TB', type: 'HDD', interface_type: 'SATA III', size_mb: 3815447, vendor: 'Western Digital', firmware: '80.00A80' },
];

const BOARDS = [
  { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'B660M DS3H DDR4' },
  { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'PRIME B660M-A D4' },
  { manufacturer: 'Micro-Star International Co., Ltd.', model: 'PRO B760M-A DDR4' },
  { manufacturer: 'ASRock', model: 'B550M Pro4' },
  { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'TUF GAMING B550M-PLUS' },
  { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'B450M DS3H' },
  { manufacturer: 'Dell Inc.', model: '0R3J2V' },
  { manufacturer: 'HP Inc.', model: '8768' },
  { manufacturer: 'Lenovo', model: '3733' },
  { manufacturer: 'Micro-Star International Co., Ltd.', model: 'MAG B550 TOMAHAWK' },
  { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG STRIX B760-F GAMING WIFI' },
  { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'X570 AORUS ELITE' },
  { manufacturer: 'ASRock', model: 'B760M Steel Legend WiFi' },
  { manufacturer: 'Intel Corporation', model: 'H610M S2H DDR4' },
];

const BIOS_VENDORS = [
  'American Megatrends International, LLC.',
  'Insyde Corp.',
  'Dell Inc.',
  'HP Inc.',
  'ASUS Global Pte. Ltd.',
];

function hexByte(n) { return pad2(Math.max(0, Math.min(255, n)).toString(16).toUpperCase()); }

function buildMac(index) {
  const oui = ['D8:BB:C1', 'C8:5B:76', '00:1B:21', '3C:7C:3F', 'A4:5E:60', 'F0:2F:74', '8C:16:45'][index % 7];
  return `${oui}:${hexByte(0x10 + index)}:${hexByte(0x40 + ((index * 7) % 160))}`;
}

const ANDROID_SPECS = {
  'ANDROID-01': { os_name: 'Android 13', os_platform: 'android', architecture: 'arm64', cpu_model: 'Qualcomm Snapdragon 888', cpu_cores: 8, cpu_clock: 2.84, total_ram: 8192, total_disk: 131072, ip_address: '192.168.2.1', mac_address: 'CC:DD:EE:01:10:01', group: 'Android-Devices' },
  'ANDROID-02': { os_name: 'Android 12', os_platform: 'android', architecture: 'arm64', cpu_model: 'MediaTek Dimensity 1200', cpu_cores: 8, cpu_clock: 3.0, total_ram: 6144, total_disk: 131072, ip_address: '192.168.2.2', mac_address: 'CC:DD:EE:02:10:02', group: 'Android-Devices' },
  'ANDROID-03': { os_name: 'Android 11', os_platform: 'android', architecture: 'arm64', cpu_model: 'Samsung Exynos 2100', cpu_cores: 8, cpu_clock: 2.9, total_ram: 8192, total_disk: 262144, ip_address: '192.168.2.3', mac_address: 'CC:DD:EE:03:10:03', group: 'Android-Devices' },
};

const SERVER_SPECS = {
  'SERVER-01': { os_name: 'Ubuntu Server 22.04 LTS', os_platform: 'linux', architecture: 'x64', cpu_model: 'Intel Xeon E5-2680 v4', cpu_cores: 14, cpu_clock: 2.4, total_ram: 65536, total_disk: 2097152, ip_address: '192.168.3.1', mac_address: 'DD:EE:FF:01:30:01', group: 'Server-Lab' },
  'SERVER-02': { os_name: 'Ubuntu Server 22.04 LTS', os_platform: 'linux', architecture: 'x64', cpu_model: 'AMD EPYC 7742', cpu_cores: 64, cpu_clock: 2.25, total_ram: 131072, total_disk: 4194304, ip_address: '192.168.3.2', mac_address: 'DD:EE:FF:02:30:02', group: 'Server-Lab' },
};

function buildMobileOrServerProfile(hostname, spec) {
  const isAndroid = spec.os_platform === 'android';
  const osName = spec.os_name;
  const bootTime = Math.floor(Date.now() / 1000) - (3600 * 24 + hostname.length * 1337);
  return {
    hostname,
    group_name: spec.group,
    os_name: osName,
    os_platform: spec.os_platform,
    architecture: spec.architecture,
    cpu_model: spec.cpu_model,
    cpu_cores: spec.cpu_cores,
    cpu_clock: spec.cpu_clock,
    total_ram: spec.total_ram,
    total_disk: spec.total_disk,
    ip_address: spec.ip_address,
    mac_address: spec.mac_address,
    details: {
      os: {
        name: osName,
        version: osName.split(' ').slice(-1)[0] || '-',
        build: isAndroid ? osName : (hostname === 'SERVER-01' ? '5.15.0-112-generic' : '6.8.0-40-generic'),
        architecture: spec.architecture,
        platform: isAndroid ? 'Android' : 'Linux',
        hostname,
        boot_time: bootTime,
        workgroup: isAndroid ? 'mobile' : 'server.local',
        kernel: isAndroid ? 'Linux 5.10-android' : (hostname === 'SERVER-01' ? '5.15.0-112-generic' : '6.8.0-40-generic'),
      },
      network: {
        gateway: isAndroid ? '192.168.2.254' : '192.168.3.254',
        dns: ['8.8.8.8', '1.1.1.1'],
        primary: { iface: isAndroid ? 'wlan0' : 'eth0', name: isAndroid ? 'Wi-Fi' : 'Ethernet', ip4: spec.ip_address, mac: spec.mac_address },
        interfaces: [{ iface: isAndroid ? 'wlan0' : 'eth0', name: isAndroid ? 'Wi-Fi' : 'Ethernet', type: isAndroid ? 'wireless' : 'wired', default: true, ip4: spec.ip_address, ip4_subnet: '255.255.255.0', mac: spec.mac_address, gateway: isAndroid ? '192.168.2.254' : '192.168.3.254', dns: ['8.8.8.8', '1.1.1.1'] }],
      },
      bios: { vendor: isAndroid ? 'OEM Firmware' : 'American Megatrends International, LLC.', version: isAndroid ? '1.0.0' : '2.10', release_date: isAndroid ? '2023-01-01' : '2022-06-01', mode: 'UEFI' },
      motherboard: { manufacturer: isAndroid ? 'OEM' : (hostname === 'SERVER-01' ? 'Dell Inc.' : 'Supermicro'), model: isAndroid ? spec.cpu_model : (hostname === 'SERVER-01' ? 'PowerEdge R640' : 'H12SSL-i'), version: '1.0', serial: `SIM-${hostname}` },
      cpu: { manufacturer: spec.cpu_model.split(' ')[0], model: spec.cpu_model, cores: spec.cpu_cores, physical_cores: isAndroid ? spec.cpu_cores : Math.max(2, Math.floor(spec.cpu_cores / 2)), clock_ghz: spec.cpu_clock, socket: isAndroid ? 'SoC' : 'LGA3647', cache_l2_kb: 2048, cache_l3_kb: 16384 },
      gpu: [{ vendor: isAndroid ? 'Integrated' : 'ASPEED', model: isAndroid ? 'Adreno/Mali Integrated' : 'ASPEED Graphics', vram_mb: isAndroid ? 512 : 256, bus: 'Integrated', vram_dynamic: true }],
      memory: { total_mb: spec.total_ram, modules: [{ bank: 'BANK 0', size_mb: spec.total_ram, speed_mhz: isAndroid ? 4266 : 3200, type: isAndroid ? 'LPDDR5' : 'DDR4', manufacturer: isAndroid ? 'Samsung' : 'Micron', part_number: 'SIM-MEM', form_factor: isAndroid ? 'BGA' : 'RDIMM' }] },
      storage: { total_mb: spec.total_disk, drives: [{ device: isAndroid ? '/dev/block/sda' : '/dev/sda', name: isAndroid ? 'UFS Storage' : 'Enterprise SSD', type: isAndroid ? 'UFS' : 'SSD', interface_type: isAndroid ? 'UFS 3.1' : 'SATA III', size_mb: spec.total_disk, vendor: isAndroid ? 'Samsung' : 'Intel', serial: `SIM-DISK-${hostname}`, firmware: '1.0', smart_status: 'OK' }], volumes: [{ fs: isAndroid ? '/data' : '/dev/sda1', mount: isAndroid ? '/data' : '/', type: isAndroid ? 'f2fs' : 'ext4', size_mb: spec.total_disk, used_mb: Math.round(spec.total_disk * 0.45), free_mb: Math.round(spec.total_disk * 0.55), use_percent: 45.0 }] },
    },
  };
}

const LAB_404_SPECS = {
  '404-01': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.141.72', ramSlots: 2 },
  '404-02': { osVersion: '25H2/26200', build: '10.0.26200.7019', kernel: '10.0.26200', ip: '10.167.142.128', ramSlots: 2 },
  '404-03': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.140.97', ramSlots: 2 },
  '404-04': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.129', ramSlots: 2 },
  '404-05': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.132', ramSlots: 2 },
  '404-06': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.140.96', ramSlots: 2 },
  '404-07': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.143.211', ramSlots: 1 },
  '404-08': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.134', ramSlots: 2 },
  '404-09': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.131', ramSlots: 2 },
  '404-10': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.141.252', ramSlots: 2 },
  '404-11': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.141.233', ramSlots: 2 },
  '404-12': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.140.124', ramSlots: 2 },
  '404-13': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.140.193', ramSlots: 2 },
  '404-14': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.130', ramSlots: 2 },
  '404-15': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.133', ramSlots: 2 },
  '404-16': { osVersion: '25H2/26200', build: '10.0.26200.7019', kernel: '10.0.26200', ip: '10.167.142.125', ramSlots: 2, cSizeMb: 849592 },
  '404-17': { osVersion: '25H2/26200', build: '10.0.26200.7019', kernel: '10.0.26200', ip: '10.167.140.217', ramSlots: 1, cSizeMb: 849592 },
  '404-18': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.142.126', ramSlots: 2, cSizeMb: 849592 },
  '404-19': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.143.228', ramSlots: 2, cSizeMb: 850504 },
  '404-20': { osVersion: '26H2/26300', build: '10.0.26300.9674', kernel: '10.0.26300', ip: '10.167.140.241', ramSlots: 2, cSizeMb: 850504 },
  'lab-04-MS-7D45': { linux: true, osName: 'Ubuntu 26.04.1 LTS', osVersion: '26.04', build: '7.0.0-31-generic', kernel: '7.0.0-31-generic', ip: '10.167.142.149', ramSlots: 2, driveSizeMb: 953344 },
};

function buildLab404Profile(hostname, index, specKey) {
  const spec = LAB_404_SPECS[specKey || hostname];
  if (!spec) return null;

  const mac = buildMac(index);
  const ip = spec.ip;
  const isLinux = spec.linux === true;
  const osName = isLinux ? spec.osName : `Microsoft Windows 11 Pro - ${spec.osVersion}`;
  const driveSize = spec.driveSizeMb || 953867;
  const drive = {
    device: isLinux ? '/dev/nvme0n1' : '\\\\.\\PHYSICALDRIVE0',
    name: 'KINGSTON SNVS1000G',
    type: 'NVMe SSD',
    interface_type: 'PCIe 3.0 x4',
    size_mb: driveSize,
    vendor: 'Kingston',
    serial: `50026B7686A1C2${pad2(index + 1)}`,
    firmware: 'S8501103',
    smart_status: 'OK',
  };
  const cSize = spec.cSizeMb || (index === 0 ? 850504 : 849600 + ((index * 137) % 900));
  const cFree = index === 0 ? 415795 : Math.round(cSize * (0.47 + ((index % 3) * 0.01)));
  const cUsed = cSize - cFree;
  const ramTotal = spec.ramSlots * 16384;
  const modules = [];
  for (let i = 0; i < spec.ramSlots; i++) {
    modules.push({
      bank: `BANK ${i}`,
      size_mb: 16384,
      speed_mhz: 3200,
      type: 'DDR4',
      manufacturer: 'Essencore Limited',
      part_number: 'KD4AGU880-32A160U',
      form_factor: 'DIMM',
    });
  }

  const volumes = isLinux
    ? [
      {
        fs: '/dev/nvme0n1p2',
        mount: '/',
        type: 'ext4',
        size_mb: 98109,
        used_mb: 22917,
        free_mb: 75192,
        use_percent: 23.4,
      },
      {
        fs: '/dev/nvme0n1p1',
        mount: '/boot/efi',
        type: 'vfat',
        size_mb: 96,
        used_mb: 0,
        free_mb: 96,
        use_percent: 0,
      },
    ]
    : [
      {
        fs: 'C:',
        mount: 'C:',
        label: 'C: - Local Disk',
        type: 'NTFS',
        size_mb: cSize,
        used_mb: cUsed,
        free_mb: cFree,
        use_percent: Number(((cUsed / cSize) * 100).toFixed(1)),
      },
      {
        fs: 'D:',
        mount: 'D:',
        label: 'D: - New Volume',
        type: 'NTFS',
        size_mb: 2140,
        used_mb: 0,
        free_mb: 2140,
        use_percent: 0,
      },
    ];

  return {
    hostname,
    os_name: osName,
    os_platform: isLinux ? 'linux' : 'win32',
    architecture: '64-bit',
    cpu_model: '12th Gen Intel(R) Core(TM) i7-12700F',
    cpu_cores: 20,
    cpu_clock: 2.1,
    total_ram: ramTotal,
    total_disk: driveSize,
    ip_address: ip,
    mac_address: mac,
    details: {
      os: {
        name: osName,
        version: spec.osVersion,
        build: spec.build,
        architecture: '64-bit',
        platform: isLinux ? 'Linux' : 'Windows',
        hostname,
        boot_time: Math.floor(Date.now() / 1000) - (3600 * 12 + index * 731),
        workgroup: isLinux ? 'lab404.local' : 'WORKGROUP',
        kernel: spec.kernel,
      },
      network: {
        gateway: '10.167.140.1',
        dns: ['10.167.140.1', '8.8.8.8'],
        primary: {
          iface: isLinux ? 'enp3s0' : 'Ethernet',
          name: isLinux ? 'Realtek RTL8111/8168/8411 PCI Express Gigabit Ethernet' : 'Realtek PCIe GbE Family Controller',
          ip4: ip,
          mac,
        },
        interfaces: [
          {
            iface: isLinux ? 'enp3s0' : 'Ethernet',
            name: isLinux ? 'Realtek RTL8111/8168/8411 PCI Express Gigabit Ethernet' : 'Realtek PCIe GbE Family Controller',
            type: 'wired',
            default: true,
            ip4: ip,
            ip4_subnet: '255.255.252.0',
            ip6: `fe80::${hexByte(index + 1).toLowerCase()}${hexByte(index * 3 + 7).toLowerCase()}:${hexByte(index * 5 + 9).toLowerCase()}ff:fe${hexByte(index + 0x40).toLowerCase()}:${hexByte(index * 7 + 1).toLowerCase()}`,
            mac,
            gateway: '10.167.140.1',
            dns: ['10.167.140.1', '8.8.8.8'],
          },
        ],
      },
      bios: {
        vendor: 'American Megatrends International, LLC.',
        version: '1.00',
        release_date: '2021-06-10',
        mode: 'UEFI',
      },
      motherboard: {
        manufacturer: 'Micro-Star International Co., Ltd.',
        model: 'PRO B660M-B DDR4 (MS-7D45)',
        version: '1.0',
        serial: `MS7D45B660M00${pad2(index + 1)}`,
      },
      cpu: {
        manufacturer: 'Intel',
        model: '12th Gen Intel(R) Core(TM) i7-12700F',
        cores: 20,
        physical_cores: 12,
        clock_ghz: 2.1,
        socket: 'LGA1700',
        cache_l2_kb: 12288,
        cache_l3_kb: 25600,
      },
      gpu: [
        {
          vendor: 'NVIDIA',
          model: 'NVIDIA GeForce GTX 1650',
          vram_mb: 4096,
          bus: 'PCIe 3.0 x16',
          vram_dynamic: false,
        },
      ],
      memory: {
        total_mb: ramTotal,
        modules,
      },
      storage: {
        total_mb: driveSize,
        drives: [drive],
        volumes,
      },
    },
  };
}

function buildProfile(hostname, index) {
  const osP = OS_PROFILES[index % OS_PROFILES.length];
  const cpu = CPU_PROFILES[index % CPU_PROFILES.length];
  const gpu = GPU_PROFILES[(index * 3 + 1) % GPU_PROFILES.length];
  const memKit = MEMORY_KITS[(index * 7 + 2) % MEMORY_KITS.length];
  const baseDrive = STORAGE_DRIVES[(index * 3) % STORAGE_DRIVES.length];
  const board = BOARDS[index % BOARDS.length];
  const biosIndex = index % BIOS_VENDORS.length;

  const ip = index === 0 ? '10.167.141.71' : `10.167.141.${72 + index}`;
  const mac = buildMac(index);
  const gateway = '10.167.140.1';
  const dns = index % 2 === 0 ? ['10.167.140.1', '1.1.1.1'] : ['10.167.140.1', '8.8.8.8'];
  const isWifi = index % 4 === 2;
  const iface = osP.os_platform === 'linux'
    ? { iface: 'enp3s0', name: 'Realtek RTL8111/8168/8411 PCI Express Gigabit Ethernet' }
    : (isWifi
      ? { iface: 'Wi-Fi', name: 'Intel(R) Wi-Fi 6 AX201 160MHz' }
      : { iface: 'Ethernet', name: 'Realtek PCIe GbE Family Controller' });

  const driveSize = baseDrive.size_mb;
  const serialSuffix = pad2((index * 13) % 97) + hexByte(0x20 + index);
  const drive = {
    device: osP.os_platform === 'linux' ? '/dev/nvme0n1' : '\\\\.\\PHYSICALDRIVE0',
    name: baseDrive.name,
    type: baseDrive.type,
    interface_type: baseDrive.interface_type,
    size_mb: driveSize,
    vendor: baseDrive.vendor,
    serial: `${baseDrive.vendor.slice(0, 3).toUpperCase()}${String(2024 + (index % 3))}${serialSuffix}${pad2(index + 1)}`,
    firmware: baseDrive.firmware,
    smart_status: 'OK',
  };

  const usableMb = Math.round(driveSize * 0.93);
  const freePct = 0.28 + ((index * 7) % 37) / 100;
  const volumes = [];
  if (osP.os_platform === 'win32' && index % 3 === 0) {
    const cSize = Math.round(usableMb * 0.38);
    const dSize = usableMb - cSize;
    volumes.push(
      { fs: 'C:', mount: 'C:', type: osP.file_system, size_mb: cSize, used_mb: Math.round(cSize * (1 - freePct)), free_mb: Math.round(cSize * freePct), use_percent: Number(((1 - freePct) * 100).toFixed(1)) },
      { fs: 'D:', mount: 'D:', type: osP.file_system, size_mb: dSize, used_mb: Math.round(dSize * (1 - freePct)), free_mb: Math.round(dSize * freePct), use_percent: Number(((1 - freePct) * 100).toFixed(1)) }
    );
  } else {
    const mount = osP.os_platform === 'linux' ? '/' : 'C:';
    const fsName = osP.os_platform === 'linux' ? 'nvme0n1p2' : 'C:';
    volumes.push({
      fs: fsName,
      mount,
      type: osP.file_system,
      size_mb: usableMb,
      used_mb: Math.round(usableMb * (1 - freePct)),
      free_mb: Math.round(usableMb * freePct),
      use_percent: Number(((1 - freePct) * 100).toFixed(1)),
    });
  }

  const modules = memKit.modules.map((m, i) => ({
    bank: `BANK ${i}`,
    size_mb: m.size_mb,
    speed_mhz: m.speed_mhz,
    type: m.type,
    manufacturer: m.manufacturer,
    part_number: m.part_number,
    form_factor: 'DIMM',
  }));

  const biosVersion = ['F', '1', '2', 'H', '3'][biosIndex] + '.' + (10 + index) + '.' + ((index * 3) % 9);
  const biosReleaseYear = 2020 + (index % 5);
  const biosReleaseMonth = pad2(1 + ((index * 5) % 12));
  const biosReleaseDay = pad2(1 + ((index * 11) % 27));

  const osVersionLabel = `${osP.name} ${osP.version}`;
  const bootTime = Math.floor(Date.now() / 1000) - (3600 * 12 + index * 731);

  return {
    hostname,
    os_name: osVersionLabel,
    os_platform: osP.os_platform,
    architecture: 'x64',
    cpu_model: cpu.model,
    cpu_cores: cpu.cores,
    cpu_clock: cpu.clock_ghz,
    total_ram: memKit.total_mb,
    total_disk: driveSize,
    ip_address: ip,
    mac_address: mac,
    details: {
      os: {
        name: osP.name,
        version: osP.version,
        build: osP.build,
        architecture: 'x64',
        platform: osP.platform,
        hostname,
        boot_time: bootTime,
        workgroup: osP.workgroup,
        kernel: osP.kernel,
      },
      network: {
        gateway,
        dns,
        primary: { iface: iface.iface, name: iface.name, ip4: ip, mac },
        interfaces: [
          {
            iface: iface.iface,
            name: iface.name,
            type: isWifi && osP.os_platform === 'win32' ? 'wireless' : 'wired',
            default: true,
            ip4: ip,
            ip4_subnet: '255.255.252.0',
            ip6: `fe80::${hexByte(index + 1).toLowerCase()}${hexByte(index * 3 + 7).toLowerCase()}:${hexByte(index * 5 + 9).toLowerCase()}ff:fe${hexByte(index + 0x40).toLowerCase()}:${hexByte(index * 7 + 1).toLowerCase()}`,
            mac,
            gateway,
            dns,
          },
        ],
      },
      bios: {
        vendor: BIOS_VENDORS[biosIndex],
        version: biosVersion,
        release_date: `${biosReleaseYear}-${biosReleaseMonth}-${biosReleaseDay}`,
        mode: index % 6 === 5 ? 'Legacy BIOS' : 'UEFI',
      },
      motherboard: {
        manufacturer: board.manufacturer,
        model: board.model,
        version: 'x.x',
        serial: `MB${String(404000 + index * 137).padStart(8, '0')}`,
      },
      cpu: {
        manufacturer: cpu.manufacturer,
        model: cpu.model,
        cores: cpu.cores,
        physical_cores: cpu.physical_cores,
        clock_ghz: cpu.clock_ghz,
        socket: cpu.socket,
        cache_l2_kb: cpu.cache_l2_kb,
        cache_l3_kb: cpu.cache_l3_kb,
      },
      gpu: [gpu],
      memory: {
        total_mb: memKit.total_mb,
        modules,
      },
      storage: {
        total_mb: driveSize,
        drives: [drive],
        volumes,
      },
    },
  };
}

function parseReferenceMap(args) {
  const map = {};
  if (args.map) {
    for (const pair of String(args.map).split(',')) {
      const parts = pair.split(':');
      const node = (parts[0] || '').trim();
      const ref = (parts[1] || '').trim();
      if (node && ref) map[node] = ref;
    }
  }
  return map;
}

const args = parseArgs(process.argv.slice(2));
const nodes = buildNodeList(args);
const referenceMap = parseReferenceMap(args);
const server = args.server || process.env.SERVER_URL || 'http://localhost:3000';
const group = args.group || process.env.GROUP_NAME || 'LAB-404';
const intervalSec = Math.max(10, parseInt(args.interval || process.env.HEARTBEAT_INTERVAL || '25', 10) || 25);
const apiKey = args.apiKey || process.env.API_KEY || '';
const staggerMs = Math.max(0, parseInt(args.stagger || process.env.STAGGER_MS || '200', 10) || 200);

if (nodes.length === 0) {
  console.error('[simulate-lab] Tidak ada node. Gunakan --nodes=404-01,404-02 atau --count=21');
  process.exit(1);
}

const base = server.replace(/\/+$/, '');
const parsedUrl = new URL(base);
const state = {};
const profiles = {};
const appliedRefs = [];
nodes.forEach((hostname, index) => {
  if (ANDROID_SPECS[hostname]) {
    profiles[hostname] = buildMobileOrServerProfile(hostname, ANDROID_SPECS[hostname]);
    appliedRefs.push(`${hostname}->ANDROID`);
    return;
  }
  if (SERVER_SPECS[hostname]) {
    profiles[hostname] = buildMobileOrServerProfile(hostname, SERVER_SPECS[hostname]);
    appliedRefs.push(`${hostname}->SERVER`);
    return;
  }
  const refKey = referenceMap[hostname] || (LAB_404_SPECS[hostname] ? hostname : null);
  if (refKey) {
    const refProfile = buildLab404Profile(hostname, index, refKey);
    if (refProfile) {
      profiles[hostname] = refProfile;
      appliedRefs.push(`${hostname}->${refKey}`);
      return;
    }
    console.warn(`[simulate-lab] Referensi "${refKey}" untuk ${hostname} tidak ditemukan; memakai profil generik.`);
  }
  profiles[hostname] = buildProfile(hostname, index);
});

console.log(`[simulate-lab] Single-process mode: ${nodes.length} node simulasi (profil hardware unik per node)`);
console.log(`[simulate-lab] Server: ${server} | Default Group: ${group} | Interval: ${intervalSec}s | Stagger: ${staggerMs}ms | Media: false`);
console.log(`[simulate-lab] Mapping referensi: ${appliedRefs.join(', ') || '-'}`);
console.log(`[simulate-lab] Contoh node: ${nodes[0]} -> IP ${profiles[nodes[0]].ip_address} | ${profiles[nodes[0]].os_name} | ${profiles[nodes[0]].cpu_model}`);

function fakeTelemetry(hostname) {
  let seed = 0;
  for (let i = 0; i < hostname.length; i++) seed = (seed * 31 + hostname.charCodeAt(i)) % 997;
  return {
    cpu_percent: randRange(10 + (seed % 15), 65 + (seed % 20)),
    ram_percent: randRange(30, 78),
    disk_percent: randRange(35, 82),
    battery_percent: randRange(55, 100),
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
      const chunks = [];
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
  const profile = profiles[hostname];
  const st = state[hostname] || { fails: 0 };
  state[hostname] = st;
  try {
    const res = await postJson('/api/heartbeat', {
      groupName: profile.group_name || group,
      inventory: profile,
      telemetry: fakeTelemetry(hostname),
    });
    if (res.status === 200 && res.body.success) {
      st.fails = 0;
      st.nodeId = res.body.nodeId || st.nodeId || null;
      return true;
    }
    st.fails += 1;
    if (st.fails === 1 || st.fails % 10 === 0) {
      console.warn(`[simulate-lab] Heartbeat gagal ${hostname}: HTTP ${res.status} ${res.body && res.body.message ? '- ' + res.body.message : ''}`.trim());
    }
    return false;
  } catch (err) {
    st.fails += 1;
    if (st.fails === 1 || st.fails % 10 === 0) {
      console.warn(`[simulate-lab] Heartbeat error ${hostname}: ${err.message}`);
    }
    return false;
  }
}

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
