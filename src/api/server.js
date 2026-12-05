'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { openDatabase, migrate } = require('../db');
const { hashPassword, verifyPassword } = require('../auth/passwords');
const sessions = require('../auth/sessions');
const attempts = require('../auth/attempts');
const { buildCommunityRoutes } = require('./community');

const version = require('../../package.json').version;

const USERNAME_RE = /^[a-z0-9._]{3,20}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,24}$/;
const PRESENCES = ['online', 'idle', 'dnd', 'invisible'];
const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB cap on request bodies

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function fail(res, status, code, message, extra) {
  const error = Object.assign({ code, message }, extra || {});
  send(res, status, { error });
}

function noContent(res) {
  res.writeHead(204);
  res.end();
}

/** Fixed-window in-memory rate limiter, keyed per route + caller. */
class RateLimiter {
  constructor(windowMs, max) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map();
  }
  check(key) {
    const now = Date.now();
    let bucket = this.hits.get(key);
    if (!bucket || now - bucket.start >= this.windowMs) {
      bucket = { start: now, count: 0 };
      this.hits.set(key, bucket);
    }
    bucket.count += 1;
    if (this.hits.size > 10000) this.prune(now);
    if (bucket.count > this.max) {
      return { allowed: false, retryAfterMs: this.windowMs - (now - bucket.start) };
    }
    return { allowed: true, retryAfterMs: 0 };
  }
  prune(now) {
    for (const [key, bucket] of this.hits) {
      if (now - bucket.start >= this.windowMs) this.hits.delete(key);
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(
          Object.assign(new Error('Request body exceeds 1 MiB.'), {
            status: 413,
            code: 'payload_too_large',
          })
        );
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(
          Object.assign(new Error('Request body is not valid JSON.'), {
            status: 400,
            code: 'invalid_json',
          })
        );
      }
    });
    req.on('error', reject);
  });
}

/**
 * Builds the Orbit HTTP API server bound to a SQLite database file.
 * Migrations run automatically at startup and are idempotent.
 */
async function createApiServer(options = {}) {
  if (!options.dbPath) throw new Error('createApiServer requires dbPath');
  const db = openDatabase(options.dbPath);
  migrate(db);

  const limits = options.limits || {};
  const registerLimiter = new RateLimiter(60 * 60 * 1000, limits.register ?? 10);
  const loginLimiter = new RateLimiter(15 * 60 * 1000, limits.login ?? 30);

  // Dummy hash so failed logins for unknown emails take the same time as
  // failed logins for real accounts (prevents timing-based user enumeration).
  const dummyHash = await hashPassword(crypto.randomBytes(24).toString('base64'));

  const publicUser = (u) => ({
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    email: u.email,
    avatar_path: u.avatar_path,
    bio: u.bio,
    custom_status: u.custom_status,
    presence: u.presence,
    created_at: u.created_at,
  });

  const handleRegister = async (ctx, res) => {
    const rl = registerLimiter.check('ip:' + ctx.ip);
    if (!rl.allowed) {
      return fail(res, 429, 'rate_limited', 'Too many registration attempts. Try again later.', {
        retry_after_ms: rl.retryAfterMs,
      });
    }
    const b = ctx.body;
    const { username, email, password } = b;
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
      return fail(res, 400, 'invalid_username', 'Username must be 3-20 characters using a-z, 0-9, "." or "_".');
    }
    if (typeof email !== 'string' || !EMAIL_RE.test(email)) {
      return fail(res, 400, 'invalid_email', 'A valid email address is required.');
    }
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) {
      return fail(res, 400, 'weak_password', 'Password must be between 10 and 200 characters.');
    }
    const emailNorm = email.trim().toLowerCase();
    const displayName =
      typeof b.display_name === 'string' && b.display_name.trim()
        ? b.display_name.trim().slice(0, 64)
        : username;
    const existing = db
      .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
      .get(username, emailNorm);
    if (existing) {
      return fail(res, 409, 'already_exists', 'Username or email is already in use.');
    }
    const passwordHash = await hashPassword(password);
    const id = crypto.randomUUID();
    const now = Date.now();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (id, username, display_name, email, password_hash, presence, created_at)
         VALUES (?, ?, ?, ?, ?, 'online', ?)`
      ).run(id, username, displayName, emailNorm, passwordHash, now);
      db.prepare('INSERT INTO user_settings (user_id) VALUES (?)').run(id);
    });
    tx();
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    const { token } = sessions.createSession(db, id, ctx.deviceName, ctx.ip);
    return send(res, 201, { token, user: publicUser(user) });
  };

  const handleLogin = async (ctx, res) => {
    const rl = loginLimiter.check('ip:' + ctx.ip);
    if (!rl.allowed) {
      return fail(res, 429, 'rate_limited', 'Too many login attempts. Try again later.', {
        retry_after_ms: rl.retryAfterMs,
      });
    }
    const b = ctx.body;
    if (typeof b.email !== 'string' || typeof b.password !== 'string' || !b.email || !b.password) {
      return fail(res, 400, 'invalid_request', 'Email and password are required.');
    }
    const emailNorm = b.email.trim().toLowerCase();
    const lockKey = 'email:' + emailNorm;
    if (attempts.isLocked(db, lockKey)) {
      const row = db.prepare('SELECT locked_until FROM login_attempts WHERE key = ?').get(lockKey);
      return fail(res, 423, 'account_locked', 'Too many failed attempts. Try again later.', {
        locked_until: row ? row.locked_until : null,
      });
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(emailNorm);
    const hashToVerify = user && !user.deleted_at ? user.password_hash : dummyHash;
    const valid = await verifyPassword(hashToVerify, b.password);
    if (!valid || !user || user.deleted_at) {
      const lockedUntil = attempts.registerFailure(db, lockKey);
      return fail(
        res,
        401,
        'invalid_credentials',
        'Incorrect email or password.',
        lockedUntil ? { locked_until: lockedUntil } : undefined
      );
    }
    attempts.clearFailures(db, lockKey);
    db.prepare(
      "UPDATE users SET presence = CASE WHEN presence = 'invisible' THEN 'invisible' ELSE 'online' END WHERE id = ?"
    ).run(user.id);
    const { token } = sessions.createSession(db, user.id, ctx.deviceName, ctx.ip);
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return send(res, 200, { token, user: publicUser(fresh) });
  };

  const handleLogout = (ctx, res) => {
    sessions.revokeSession(db, ctx.session.id, ctx.user.id);
    return noContent(res);
  };

  const handleGetMe = (ctx, res) => send(res, 200, publicUser(ctx.user));

  const handlePatchMe = (ctx, res) => {
    const b = ctx.body;
    const updates = [];
    const params = [];
    const set = (column, value) => {
      updates.push(`${column} = ?`);
      params.push(value);
    };
    if ('display_name' in b) {
      const dn = typeof b.display_name === 'string' ? b.display_name.trim().slice(0, 64) : '';
      if (!dn) return fail(res, 400, 'invalid_display_name', 'Display name cannot be empty.');
      set('display_name', dn);
    }
    if ('bio' in b) {
      if (typeof b.bio !== 'string' || b.bio.length > 500) {
        return fail(res, 400, 'invalid_bio', 'Bio must be a string of at most 500 characters.');
      }
      set('bio', b.bio);
    }
    if ('custom_status' in b) {
      if (typeof b.custom_status !== 'string' || b.custom_status.length > 128) {
        return fail(res, 400, 'invalid_status', 'Custom status must be at most 128 characters.');
      }
      set('custom_status', b.custom_status);
    }
    if ('presence' in b) {
      if (!PRESENCES.includes(b.presence)) {
        return fail(res, 400, 'invalid_presence', 'Presence must be online, idle, dnd or invisible.');
      }
      set('presence', b.presence);
    }
    if ('avatar_path' in b) {
      const av = b.avatar_path;
      if (
        av !== null &&
        (typeof av !== 'string' || av.length === 0 || av.length > 200 || av.includes('..') ||
          !/^[A-Za-z0-9_\-./]+$/.test(av))
      ) {
        return fail(res, 400, 'invalid_avatar', 'Invalid avatar path.');
      }
      set('avatar_path', av);
    }
    if (updates.length === 0) {
      return fail(res, 400, 'nothing_to_update', 'No supported fields in request body.');
    }
    params.push(ctx.user.id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
    return send(res, 200, publicUser(fresh));
  };

  const handlePassword = async (ctx, res) => {
    const b = ctx.body;
    if (typeof b.current_password !== 'string' || typeof b.new_password !== 'string') {
      return fail(res, 400, 'invalid_request', 'current_password and new_password are required.');
    }
    const ok = await verifyPassword(ctx.user.password_hash, b.current_password);
    if (!ok) return fail(res, 403, 'invalid_password', 'Current password is incorrect.');
    if (b.new_password.length < 10 || b.new_password.length > 200) {
      return fail(res, 400, 'weak_password', 'New password must be between 10 and 200 characters.');
    }
    const newHash = await hashPassword(b.new_password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, ctx.user.id);
    // Changing the password invalidates every other device's session.
    sessions.revokeAllOtherSessions(db, ctx.user.id, ctx.session.id);
    return noContent(res);
  };

  const handleListSessions = (ctx, res) => {
    const rows = sessions.listSessions(db, ctx.user.id);
    return send(res, 200, {
      sessions: rows.map((s) => Object.assign({}, s, { current: s.id === ctx.session.id })),
    });
  };

  const handleRevokeSession = (ctx, res, m) => {
    if (m[1] === ctx.session.id) {
      return fail(res, 409, 'current_session', 'Use POST /api/auth/logout to end the current session.');
    }
    const ok = sessions.revokeSession(db, m[1], ctx.user.id);
    return ok ? noContent(res) : fail(res, 404, 'not_found', 'Session not found.');
  };

  const handleDeleteMe = async (ctx, res) => {
    const ok = await verifyPassword(ctx.user.password_hash, String(ctx.body.password || ''));
    if (!ok) return fail(res, 403, 'invalid_password', 'Password confirmation failed.');
    const id = ctx.user.id;
    const tx = db.transaction(() => {
      // Soft delete: anonymize the account, revoke sessions, keep rows for
      // referential integrity and moderation history. No silent data destruction.
      db.prepare(
        `UPDATE users SET deleted_at = ?, username = ?, display_name = 'Deleted User',
           email = ?, bio = '', custom_status = '', avatar_path = NULL,
           presence = 'offline', password_hash = ?
         WHERE id = ?`
      ).run(
        Date.now(),
        'deleted_' + id.replace(/-/g, '').slice(0, 12),
        'deleted-' + id + '@users.orbit.invalid',
        dummyHash,
        id
      );
      sessions.revokeAllSessions(db, id);
    });
    tx();
    return noContent(res);
  };

  const authRoutes = [
    { method: 'POST', pattern: /^\/api\/auth\/register$/, auth: false, handler: handleRegister },
    { method: 'POST', pattern: /^\/api\/auth\/login$/, auth: false, handler: handleLogin },
    { method: 'POST', pattern: /^\/api\/auth\/logout$/, auth: true, handler: handleLogout },
    { method: 'GET', pattern: /^\/api\/users\/@me$/, auth: true, handler: handleGetMe },
    { method: 'PATCH', pattern: /^\/api\/users\/@me$/, auth: true, handler: handlePatchMe },
    { method: 'DELETE', pattern: /^\/api\/users\/@me$/, auth: true, handler: handleDeleteMe },
    { method: 'POST', pattern: /^\/api\/users\/@me\/password$/, auth: true, handler: handlePassword },
    { method: 'GET', pattern: /^\/api\/users\/@me\/sessions$/, auth: true, handler: handleListSessions },
    {
      method: 'DELETE',
      pattern: /^\/api\/users\/@me\/sessions\/([A-Za-z0-9-]+)$/,
      auth: true,
      handler: handleRevokeSession,
    },
  ];

  const routes = [...authRoutes, ...buildCommunityRoutes(db)];

  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'GET' && pathname === '/health') {
        return send(res, 200, { status: 'ok', version, service: 'orbit-api' });
      }
      if (!pathname.startsWith('/api/')) {
        return fail(res, 404, 'not_found', 'Unknown route.');
      }
      if (!['GET', 'POST', 'PATCH', 'DELETE', 'PUT'].includes(req.method)) {
        return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
      }
      const ctx = {
        ip: req.socket.remoteAddress || 'unknown',
        deviceName: String(req.headers['x-orbit-device'] || 'unknown'),
        body: {},
      };
      if (req.method !== 'GET') {
        try {
          ctx.body = await readBody(req);
        } catch (e) {
          return fail(res, e.status || 400, e.code || 'invalid_json', e.message);
        }
        if (ctx.body === null || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) {
          return fail(res, 400, 'invalid_body', 'Request body must be a JSON object.');
        }
      }
      const authHeader = req.headers.authorization;
      if (typeof authHeader === 'string') {
        const parts = authHeader.split(' ');
        if (parts.length === 2 && parts[0].toLowerCase() === 'bearer' && parts[1]) {
          const valid = sessions.validateSession(db, parts[1]);
          if (valid) {
            ctx.session = valid.session;
            ctx.user = valid.user;
          }
        }
      }
      let pathMatched = false;
      for (const route of routes) {
        const m = pathname.match(route.pattern);
        if (!m) continue;
        pathMatched = true;
        if (req.method !== route.method) continue;
        if (route.auth && !ctx.user) {
          return fail(res, 401, 'unauthorized', 'Authentication required.');
        }
        return await route.handler(ctx, res, m);
      }
      return fail(
        res,
        pathMatched ? 405 : 404,
        pathMatched ? 'method_not_allowed' : 'not_found',
        pathMatched ? 'Method not allowed for this route.' : 'Unknown route.'
      );
    } catch (err) {
      console.error('[orbit-api] internal error:', err);
      if (!res.headersSent) return fail(res, 500, 'internal_error', 'An internal error occurred.');
      res.end();
    }
  });

  return { server, db };
}

module.exports = { createApiServer };