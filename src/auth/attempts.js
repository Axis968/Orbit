'use strict';

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000; // failures older than this reset the counter
const LOCKOUT_MS = 15 * 60 * 1000; // lock duration once MAX_FAILURES is hit

/** True while the key (e.g. "email:user@example.com") is locked out. */
function isLocked(db, key) {
  const row = db.prepare('SELECT locked_until FROM login_attempts WHERE key = ?').get(key);
  return Boolean(row && row.locked_until && row.locked_until > Date.now());
}

/**
 * Records a failed attempt. Returns the locked_until timestamp when this
 * failure triggered a lockout, otherwise null. Failures outside the sliding
 * window restart the counter instead of accumulating forever.
 */
function registerFailure(db, key) {
  const now = Date.now();
  const row = db.prepare('SELECT * FROM login_attempts WHERE key = ?').get(key);
  if (!row) {
    db.prepare(
      'INSERT INTO login_attempts (key, fail_count, window_started_at, locked_until) VALUES (?, 1, ?, NULL)'
    ).run(key, now);
    return null;
  }
  if (row.locked_until && row.locked_until > now) return row.locked_until;
  if (!row.window_started_at || now - row.window_started_at > WINDOW_MS) {
    db.prepare(
      'UPDATE login_attempts SET fail_count = 1, window_started_at = ?, locked_until = NULL WHERE key = ?'
    ).run(now, key);
    return null;
  }
  const failCount = row.fail_count + 1;
  if (failCount >= MAX_FAILURES) {
    const lockedUntil = now + LOCKOUT_MS;
    db.prepare('UPDATE login_attempts SET fail_count = ?, locked_until = ? WHERE key = ?').run(
      failCount,
      lockedUntil,
      key
    );
    return lockedUntil;
  }
  db.prepare('UPDATE login_attempts SET fail_count = ? WHERE key = ?').run(failCount, key);
  return null;
}

/** Clears failure state after a successful login. */
function clearFailures(db, key) {
  db.prepare('DELETE FROM login_attempts WHERE key = ?').run(key);
}

module.exports = { isLocked, registerFailure, clearFailures, MAX_FAILURES, WINDOW_MS, LOCKOUT_MS };