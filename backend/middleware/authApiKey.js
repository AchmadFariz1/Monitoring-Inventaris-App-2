'use strict';

const { get } = require('../db');

/**
 * Express middleware that authenticates requests using an API key.
 *
 * Reads the `x-api-key` header, looks it up in the `api_keys` table,
 * and either rejects the request (HTTP 401) or attaches the key record
 * to `req.apiKey` and calls `next()`.
 *
 * Requirements: 2.1, 2.2
 */
function authApiKey(req, res, next) {
  const apiKey = req.headers['x-api-key'];

  if (!apiKey) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'API key required. Include x-api-key header.',
    });
  }

  const keyRecord = get(
    'SELECT * FROM api_keys WHERE key_value = ? AND is_active = 1',
    [apiKey]
  );

  if (!keyRecord) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or inactive API key.',
    });
  }

  req.apiKey = keyRecord;
  next();
}

module.exports = authApiKey;
