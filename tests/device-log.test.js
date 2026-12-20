'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('device log history (Log button + modal)', () => {
  test('backend /api/events menyaring berdasarkan nodeId', () => {
    const src = read('backend/routes/events.js');
    expect(src).toContain('req.query.nodeId');
    expect(src).toContain('e.node_id = ?');
    expect(src).toContain('Number.isInteger(nodeId)');
  });

  test('dashboard punya modal riwayat log dan tombol Log', () => {
    const html = read('dashboard/index.html');
    expect(html).toContain('id="modal-device-log"');
    expect(html).toContain('id="btn-node-log"');
    expect(html).toContain('id="device-log-body"');
    expect(html).toContain('id="btn-device-log-export"');
  });

  test('devices.js membuka log per perangkat tanpa alert/confirm', () => {
    const src = read('dashboard/js/devices.js');
    expect(src).toContain('openDeviceLog');
    expect(src).toContain('/api/events?nodeId=');
    expect(src).toContain('nc-log-btn');
    expect(src).not.toMatch(/\balert\s*\(/);
    expect(src).not.toMatch(/\bconfirm\s*\(/);
  });

  test('modal log mengikuti variabel dark-mode proyek', () => {
    const css = read('dashboard/css/devices.css');
    expect(css).toContain('.device-log-table');
    expect(css).toContain('var(--bdr)');
    expect(css).toContain('body.dark-mode');
  });
});
