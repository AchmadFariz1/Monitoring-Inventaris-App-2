'use strict';

const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const authSession = require('../middleware/authSession');

const router = express.Router();

// The login screen lives in dashboard/index.html (#login-view, toggled by
// dashboard/js/app.js): GET /login serves that shell, and app.js shows the
// login card while /api/account/me reports no session.
const dashboardIndexHtml = path.join(__dirname, '..', '..', 'dashboard', 'index.html');

/**
 * GET /login
 * Serve the dashboard shell (which renders the login view when logged out).
 * Redirect to dashboard root if already authenticated.
 */
router.get('/login', (req, res) => {
  if (req.session && req.session.userId) {
    return res.redirect('/');
  }
  res.sendFile(dashboardIndexHtml);
});

/**
 * POST /api/auth/login
 * Validate credentials, create session, return JSON.
 * Accepts either identifier: the form is labelled "Username"
 * (seeded account: username "Asisten1", email "admin@eitss.local"),
 * so match the supplied value against both columns.
 */
router.post('/api/auth/login', async (req, res) => {
  const { email, username, identifier, password } = req.body || {};
  const loginValue = String(email || username || identifier || '').trim();

  if (!loginValue || !password) {
    return res.status(400).json({ success: false, message: 'Username dan password wajib diisi.' });
  }

  const user = db.get(
    'SELECT * FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)',
    [loginValue, loginValue]
  );
  if (!user) {
    return res.status(401).json({ success: false, message: 'Username atau password salah.' });
  }

  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) {
    return res.status(401).json({ success: false, message: 'Username atau password salah.' });
  }

  req.session.userId = user.id;
  const token = authSession.signToken(user.id);
  res.json({ success: true, username: user.username, token });
});

/**
 * POST /api/auth/logout
 * Destroy session, redirect to /login.
 */
router.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;
