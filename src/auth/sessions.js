'use strict';

const crypto = require('node:crypto');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_RENEW_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // renew inside last 7 days

function newId() {
  return crypto.randomUUID();
}

function newToken() {
  // 256-bit random token; only its SHA-256 hash is ever stored.
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashIp(ip) {
  return crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 16);
}

/** Creates a session row and returns the raw token (shown once to the client). */
function createSession(db, userId, deviceName, ip) {
  const token = newToken();
  const now = Date.now();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, device_name, ip_hash,
       created_at, last_seen_at, expires_at, revoked)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(
    newId(),
    userId,
    hashToken(token),
    String(deviceName || 'unknown').slice(0, 120),
    ip ? hashIp(ip) : null,
    now,
    now,
    now + SESSION_TTL_MS
  );
  return { token };
}

/**
 * Validates a raw session token. Returns { session, user } or null.
 * Sliding renewal extends the expiry when the session is used within its
 * final week. Deleted or banned (deleted_at) users always fail validation.
 */
function validateSession(db, token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 200) return null;
  const now = Date.now();
  const session = db
    .prepare('SELECT * FROM sessions WHERE token_hash = ? AND revoked = 0')
    .get(hashToken(token));
  if (!session || session.expires_at <= now) return null;
  const expiresAt =
    session.expires_at - now < SESSION_RENEW_THRESHOLD_MS ? now + SESSION_TTL_MS : session.expires_at;
  db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(
    now,
    expiresAt,
    session.id
  );
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id);
  if (!user || user.deleted_at) return null;
  return { session, user };
}

/** Revokes one session owned by userId. Returns true if a row was affected. */
function revokeSession(db, sessionId, userId) {
  return (
    db.prepare('UPDATE sessions SET revoked = 1 WHERE id = ? AND user_id = ?').run(
      sessionId,
      userId
    ).changes > 0
  );
}

function revokeAllSessions(db, userId) {
  db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').run(userId);
}

function revokeAllOtherSessions(db, userId, keepSessionId) {
  db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND id != ?').run(
    userId,
    keepSessionId
  );
}

/** Active sessions for device management. Token hashes are never exposed. */
function listSessions(db, userId) {
  return db
    .prepare(
      `SELECT id, device_name, created_at, last_seen_at, expires_at
       FROM sessions WHERE user_id = ? AND revoked = 0
       ORDER BY last_seen_at DESC`
    )
    .all(userId);
}

module.exports = {
  createSession,
  validateSession,
  revokeSession,
  revokeAllSessions,
  revokeAllOtherSessions,
  listSessions,
  hashIp,
  SESSION_TTL_MS,
};