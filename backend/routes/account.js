'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const authSession = require('../middleware/authSession');

const router = express.Router();

/**
 * GET /api/account/me
 * Return authenticated user's profile.
 */
router.get('/api/account/me', authSession, (req, res) => {
  res.json({ success: true, user: req.user });
});

/**
 * PUT /api/account/email
 * Update user's email address.
 */
router.put('/api/account/email', authSession, (req, res) => {
  const { email } = req.body || {};
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, message: 'Format email tidak valid.' });
  }

  const existing = db.get('SELECT id FROM users WHERE email = ? AND id != ?', [email, req.user.id]);
  if (existing) {
    return res.status(409).json({ success: false, message: 'Email sudah digunakan oleh akun lain.' });
  }

  db.run('UPDATE users SET email = ? WHERE id = ?', [email, req.user.id]);
  res.json({ success: true, email });
});

/**
 * PUT /api/account/password
 * Verify old password and update with new bcrypt hash (cost >= 10).
 */
router.put('/api/account/password', authSession, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!oldPassword || !newPassword || newPassword.length < 6) {
    return res.status(400).json({
      success: false,
      message: 'Password lama dan password baru (minimal 6 karakter) wajib diisi.',
    });
  }

  const user = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  const valid = await bcrypt.compare(oldPassword, user.password_hash);
  if (!valid) {
    return res.status(401).json({ success: false, message: 'Password lama salah.' });
  }

  const newHash = await bcrypt.hash(newPassword, 10);
  db.run('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);
  res.json({ success: true, message: 'Password berhasil diperbarui.' });
});

/**
 * PUT /api/account/avatar
 * Update user's avatar data URL.
 */
router.put('/api/account/avatar', authSession, (req, res) => {
  const { avatar_url } = req.body || {};
  db.run('UPDATE users SET avatar_url = ? WHERE id = ?', [avatar_url || null, req.user.id]);
  res.json({ success: true, avatar_url: avatar_url || null });
});

/**
 * GET /api/account/settings
 * Return threshold and preference settings for current user.
 */
router.get('/api/account/settings', authSession, (req, res) => {
  let settings = db.get('SELECT * FROM settings WHERE user_id = ?', [req.user.id]);
  if (!settings) {
    settings = {
      user_id: req.user.id,
      cpu_threshold: 90,
      ram_threshold: 85,
      disk_threshold: 90,
      heartbeat_interval: 30,
      language: 'id',
      timezone: 'Asia/Jakarta',
      notifications_enabled: 0,
    };
  }
  res.json({
    success: true,
    settings: {
      ...settings,
      theme: req.user.theme || 'light',
    },
  });
});

/**
 * PUT /api/account/settings
 * Update threshold, interval, and theme preferences.
 */
router.put('/api/account/settings', authSession, (req, res) => {
  const body = req.body || {};
  const existing = db.get('SELECT * FROM settings WHERE user_id = ?', [req.user.id]);

  const cpu = Number(body.cpu_threshold ?? existing?.cpu_threshold ?? 90);
  const ram = Number(body.ram_threshold ?? existing?.ram_threshold ?? 85);
  const disk = Number(body.disk_threshold ?? existing?.disk_threshold ?? 90);
  const interval = Number(body.heartbeat_interval ?? existing?.heartbeat_interval ?? 30);
  const language = body.language ?? existing?.language ?? 'id';
  const timezone = body.timezone ?? existing?.timezone ?? 'Asia/Jakarta';
  const notifications = body.notifications_enabled !== undefined
    ? (body.notifications_enabled ? 1 : 0)
    : (existing?.notifications_enabled ?? 0);

  if (existing) {
    db.run(
      `UPDATE settings SET
        cpu_threshold = ?, ram_threshold = ?, disk_threshold = ?,
        heartbeat_interval = ?, language = ?, timezone = ?, notifications_enabled = ?
       WHERE user_id = ?`,
      [cpu, ram, disk, interval, language, timezone, notifications, req.user.id]
    );
  } else {
    db.run(
      `INSERT INTO settings
        (user_id, cpu_threshold, ram_threshold, disk_threshold,
         heartbeat_interval, language, timezone, notifications_enabled, seeder_done)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [req.user.id, cpu, ram, disk, interval, language, timezone, notifications]
    );
  }

  if (body.theme === 'dark' || body.theme === 'light') {
    db.run('UPDATE users SET theme = ? WHERE id = ?', [body.theme, req.user.id]);
  }

  res.json({ success: true, message: 'Pengaturan berhasil disimpan.' });
});

/**
 * POST /api/account/token
 * Generate a new API key token for agent authentication.
 */
router.post('/api/account/token', authSession, (req, res) => {
  const label = (req.body && req.body.label) || `Token ${new Date().toISOString().slice(0, 10)}`;
  const token = uuidv4();

  db.run(
    'INSERT INTO api_keys (key_value, label, user_id, is_active) VALUES (?, ?, ?, 1)',
    [token, label, req.user.id]
  );

  res.json({ success: true, token, label });
});

module.exports = router;
