// backend/middleware/authSession.js
'use strict';

const db = require('../db');

/**
 * Session-based authentication middleware.
 *
 * - If no session / userId:
 *   - API routes  → HTTP 401 JSON
 *   - Page routes → redirect /login
 * - If userId present but user no longer in DB (deleted account):
 *   - Destroy session and redirect /login
 * - Otherwise: attach user to req.user and call next()
 *
 * Implements Requirement 1.3
 */
function authSession(req, res, next) {
  if (!req.session || !req.session.userId) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Session required' });
    }
    return res.redirect('/login');
  }

  const user = db.get(
    'SELECT id, email, username, avatar_url, theme, role FROM users WHERE id = ?',
    [req.session.userId]
  );

  if (!user) {
    req.session.destroy();
    return res.redirect('/login');
  }

  req.user = user;
  next();
}

module.exports = authSession;
