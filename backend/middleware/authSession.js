'use strict';

const crypto = require('crypto');
const db = require('../db');

const TOKEN_TTL_SECONDS = 24 * 60 * 60;

function getTokenSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET wajib diatur di backend/.env.');
  return secret;
}

function signToken(userId) {
  const payload = Buffer.from(JSON.stringify({
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expected = crypto
    .createHmac('sha256', getTokenSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.uid || !data.exp) return null;
    if (data.exp < Math.floor(Date.now() / 1000)) return null;
    return data.uid;
  } catch {
    return null;
  }
}

function extractUserId(req) {
  if (req.session && req.session.userId) return req.session.userId;

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const uid = verifyToken(token);
    if (uid) return uid;
  }

  // Allow ?token= for SSE (EventSource) and <img> preview requests that cannot send custom headers
  if (req.method === 'GET' && req.query && req.query.token) {
    const uid = verifyToken(String(req.query.token));
    if (uid) return uid;
  }

  return null;
}

function authSession(req, res, next) {
  const userId = extractUserId(req);
  if (!userId) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Session required' });
    }
    return res.redirect('/login');
  }

  const user = db.get(
    'SELECT id, email, username, avatar_url, theme, role FROM users WHERE id = ?',
    [userId]
  );

  if (!user) {
    if (req.session) req.session.destroy();
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Unauthorized', message: 'User not found' });
    }
    return res.redirect('/login');
  }

  req.user = user;
  next();
}

authSession.signToken = signToken;
authSession.verifyToken = verifyToken;

module.exports = authSession;
