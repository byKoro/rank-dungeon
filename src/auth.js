const crypto = require('crypto');
const {
  createSession,
  getValidSession,
  deleteSession,
  pruneExpiredSessions,
} = require('./db');

const COOKIE_NAME = 'dc_admin_session';
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_FAILURES = 10;

const failedAttempts = new Map();

function getAdminPassword() {
  return process.env.ADMIN_PASSWORD || '#Mangosa2026';
}

function getSessionTtlMs() {
  const hours = Number(process.env.SESSION_TTL_HOURS) || 24;
  return Math.max(1, hours) * 60 * 60 * 1000;
}

function isCookieSecure() {
  return String(process.env.COOKIE_SECURE || '').toLowerCase() === 'true';
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function hashSecret(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest();
}

function verifyPassword(candidate) {
  const expected = getAdminPassword();
  const a = hashSecret(candidate);
  const b = hashSecret(expected);
  return crypto.timingSafeEqual(a, b);
}

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const rec = failedAttempts.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.firstAt > RATE_WINDOW_MS) {
    failedAttempts.delete(ip);
    return false;
  }
  return rec.count >= RATE_MAX_FAILURES;
}

function recordFailure(ip) {
  const now = Date.now();
  const rec = failedAttempts.get(ip);
  if (!rec || now - rec.firstAt > RATE_WINDOW_MS) {
    failedAttempts.set(ip, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
  }
}

function clearFailures(ip) {
  failedAttempts.delete(ip);
}

function getCookieOptions(maxAgeMs) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isCookieSecure(),
    path: '/',
    maxAge: maxAgeMs,
  };
}

function resolveSessionFromReq(req) {
  const rawToken = req.cookies?.[COOKIE_NAME];
  if (!rawToken || typeof rawToken !== 'string') return null;
  const tokenHash = hashToken(rawToken);
  const session = getValidSession(tokenHash);
  if (!session) return null;
  return { rawToken, tokenHash, session };
}

function meHandler(req, res) {
  pruneExpiredSessions();
  const resolved = resolveSessionFromReq(req);
  if (!resolved) {
    return res.json({ authenticated: false });
  }
  return res.json({
    authenticated: true,
    expiresAt: resolved.session.expires_at,
  });
}

function loginHandler(req, res) {
  const ip = getClientIp(req);
  if (isRateLimited(ip)) {
    return res.status(429).json({
      error: 'Muitas tentativas incorretas. Aguarde alguns minutos antes de tentar novamente.',
    });
  }

  const candidate = String(req.body?.password || '');
  if (!candidate || !verifyPassword(candidate)) {
    recordFailure(ip);
    return res.status(401).json({ error: 'Senha incorreta.' });
  }

  clearFailures(ip);
  pruneExpiredSessions();

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const ttlMs = getSessionTtlMs();
  const expiresAt = Date.now() + ttlMs;

  createSession(tokenHash, expiresAt);
  res.cookie(COOKIE_NAME, rawToken, getCookieOptions(ttlMs));
  return res.json({ authenticated: true, expiresAt });
}

function logoutHandler(req, res) {
  const resolved = resolveSessionFromReq(req);
  if (resolved) {
    deleteSession(resolved.tokenHash);
  }
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isCookieSecure(),
    path: '/',
  });
  return res.json({ ok: true, authenticated: false });
}

function requireAdmin(req, res, next) {
  const resolved = resolveSessionFromReq(req);
  if (!resolved) {
    return res.status(401).json({ error: 'Sessão administrativa expirada ou não autenticada.' });
  }
  req.adminSession = resolved;
  return next();
}

module.exports = {
  COOKIE_NAME,
  verifyPassword,
  meHandler,
  loginHandler,
  logoutHandler,
  requireAdmin,
};
