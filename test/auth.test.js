'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createApiServer } = require('../src/api/server');

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-api-'));
  const { server, db } = await createApiServer({
    dbPath: path.join(dir, 'orbit.db'),
    limits: { register: 1000, login: 1000 },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

async function call(base, method, route, { token, body } = {}) {
  const res = await fetch(base + route, {
    method,
    headers: Object.assign(
      { 'x-orbit-device': 'test-suite' },
      body ? { 'content-type': 'application/json' } : {},
      token ? { authorization: `Bearer ${token}` } : {}
    ),
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  if (res.status !== 204) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  }
  return { status: res.status, json };
}

const unique = (() => {
  let n = 0;
  return (prefix) => `${prefix}${Date.now()}-${++n}`;
})();

test('account lifecycle: register, profile, sessions, password, logout, delete', async () => {
  await withServer(async (base) => {
    const email = `${unique('dev')}@example.com`;
    const password = 'correct-horse-battery';

    // --- register ---
    let r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'alice_dev', email, password, display_name: 'Alice' },
    });
    assert.equal(r.status, 201);
    assert.ok(r.json.token, 'register returns a session token');
    assert.equal(r.json.user.username, 'alice_dev');
    assert.equal(r.json.user.display_name, 'Alice');
    assert.ok(
      !JSON.stringify(r.json).includes('password_hash'),
      'password hash must never appear in responses'
    );
    const token = r.json.token;

    // --- session works, unauthenticated is rejected ---
    r = await call(base, 'GET', '/api/users/@me', { token });
    assert.equal(r.status, 200);
    assert.equal(r.json.username, 'alice_dev');
    r = await call(base, 'GET', '/api/users/@me');
    assert.equal(r.status, 401);

    // --- invalid input is rejected server-side ---
    r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'BOB!', email: 'b@example.com', password: 'long-enough-password' },
    });
    assert.equal(r.status, 400);
    r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'bob_dev', email: 'not-an-email', password: 'long-enough-password' },
    });
    assert.equal(r.status, 400);
    r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'bob_dev', email: 'b@example.com', password: 'short' },
    });
    assert.equal(r.status, 400);
    r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'Alice_Dev', email: `${unique('x')}@example.com`, password },
    });
    assert.equal(r.status, 409, 'duplicate username (case-insensitive) is rejected');

    // --- profile updates persist ---
    r = await call(base, 'PATCH', '/api/users/@me', {
      token,
      body: { bio: 'hello orbit', custom_status: 'building', presence: 'idle' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.bio, 'hello orbit');
    assert.equal(r.json.presence, 'idle');
    r = await call(base, 'PATCH', '/api/users/@me', { token, body: { presence: 'sleeping' } });
    assert.equal(r.status, 400);
    r = await call(base, 'PATCH', '/api/users/@me', { token, body: { avatar_path: '../../etc/passwd' } });
    assert.equal(r.status, 400, 'path traversal in avatar path is rejected');
    r = await call(base, 'GET', '/api/users/@me', { token });
    assert.equal(r.json.custom_status, 'building');

    // --- second device + session management ---
    r = await call(base, 'POST', '/api/auth/login', { body: { email, password } });
    assert.equal(r.status, 200);
    assert.ok(r.json.token);
    const token2 = r.json.token;
    r = await call(base, 'GET', '/api/users/@me/sessions', { token });
    assert.equal(r.status, 200);
    assert.equal(r.json.sessions.length, 2);
    const otherId = r.json.sessions.find((s) => !s.current).id;
    r = await call(base, 'DELETE', `/api/users/@me/sessions/${otherId}`, { token });
    assert.equal(r.status, 204);
    r = await call(base, 'GET', '/api/users/@me', { token: token2 });
    assert.equal(r.status, 401, 'revoked session no longer authenticates');
    r = await call(base, 'GET', '/api/users/@me', { token });
    assert.equal(r.status, 200);

    // --- password change ---
    r = await call(base, 'POST', '/api/users/@me/password', {
      token,
      body: { current_password: 'wrong-password-123', new_password: 'new-long-password-1' },
    });
    assert.equal(r.status, 403);
    r = await call(base, 'POST', '/api/users/@me/password', {
      token,
      body: { current_password: password, new_password: 'new-long-password-1' },
    });
    assert.equal(r.status, 204);
    r = await call(base, 'POST', '/api/auth/login', { body: { email, password } });
    assert.equal(r.status, 401, 'old password no longer works');
    r = await call(base, 'POST', '/api/auth/login', { body: { email, password: 'new-long-password-1' } });
    assert.equal(r.status, 200);
    const token3 = r.json.token;

    // --- logout ---
    r = await call(base, 'POST', '/api/auth/logout', { token });
    assert.equal(r.status, 204);
    r = await call(base, 'GET', '/api/users/@me', { token });
    assert.equal(r.status, 401);

    // --- account deletion ---
    r = await call(base, 'DELETE', '/api/users/@me', {
      token: token3,
      body: { password: 'totally-wrong-pass' },
    });
    assert.equal(r.status, 403, 'deletion requires the correct password');
    r = await call(base, 'DELETE', '/api/users/@me', {
      token: token3,
      body: { password: 'new-long-password-1' },
    });
    assert.equal(r.status, 204);
    r = await call(base, 'GET', '/api/users/@me', { token: token3 });
    assert.equal(r.status, 401, 'sessions are revoked on deletion');
    r = await call(base, 'POST', '/api/auth/login', { body: { email, password: 'new-long-password-1' } });
    assert.equal(r.status, 401, 'deleted account cannot log in');
    r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'alice_returns', email, password: 'another-long-password' },
    });
    assert.equal(r.status, 201, 'email and identity are freed after deletion');
  });
});

test('brute-force lockout engages after 5 failed logins', async () => {
  await withServer(async (base) => {
    const email = `${unique('lock')}@example.com`;
    const password = 'target-password-123';
    let r = await call(base, 'POST', '/api/auth/register', {
      body: { username: 'lockme_dev', email, password },
    });
    assert.equal(r.status, 201);
    for (let i = 0; i < 4; i++) {
      r = await call(base, 'POST', '/api/auth/login', {
        body: { email, password: 'wrong-password-000' },
      });
      assert.equal(r.status, 401);
    }
    r = await call(base, 'POST', '/api/auth/login', { body: { email, password: 'wrong-password-000' } });
    assert.equal(r.status, 401);
    assert.ok(r.json.error.locked_until, '5th failure reports the lockout');
    r = await call(base, 'POST', '/api/auth/login', { body: { email, password } });
    assert.equal(r.status, 423, 'correct password is refused while locked');
    assert.ok(r.json.error.locked_until > Date.now());
  });
});

test('unknown and malformed routes are handled safely', async () => {
  await withServer(async (base) => {
    let r = await call(base, 'GET', '/api/nonsense');
    assert.equal(r.status, 404);
    r = await call(base, 'PUT', '/api/auth/login', { body: { email: 'a@b.co', password: 'x'.repeat(12) } });
    assert.equal(r.status, 405);
    r = await call(base, 'POST', '/api/auth/login', { body: [1, 2, 3] });
    assert.equal(r.status, 400, 'non-object JSON body is rejected');
    const res = await fetch(base + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'this is not json at all {{{',
    });
    assert.equal(res.status, 400);
  });
});