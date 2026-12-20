'use strict';

function requireRole(role) {
  return function checkRole(req, res, next) {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({ success: false, message: 'Akses tidak diizinkan.' });
    }
    next();
  };
}

module.exports = requireRole;