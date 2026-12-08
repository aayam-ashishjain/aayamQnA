const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-aayamqna-secret-change-me';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

function signHostToken(host) {
  return jwt.sign(
    { sub: host.id, email: host.email, name: host.name },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function verifyHostToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function requireHost(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.hostUser = verifyHostToken(token);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

function optionalHost(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    req.hostUser = null;
    return next();
  }
  try {
    req.hostUser = verifyHostToken(token);
  } catch {
    req.hostUser = null;
  }
  return next();
}

function requireAdmin(req, res, next) {
  const configured = String(process.env.ADMIN_SECRET || '').trim();
  if (!configured) {
    return res.status(503).json({ error: 'ADMIN_SECRET is not configured on the server.' });
  }
  const provided = String(req.headers['x-admin-secret'] || '').trim();
  if (!provided || provided.length !== configured.length) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const ok = crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(configured));
  if (!ok) return res.status(403).json({ error: 'Forbidden' });
  return next();
}

module.exports = { signHostToken, verifyHostToken, requireHost, optionalHost, requireAdmin };
