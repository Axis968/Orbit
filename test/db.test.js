'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDatabase, migrate } = require('../src/db');
const { migrations } = require('../src/db/migrations');
const sessions = require('../src/auth/sessions');

function tempDbPath(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-db-'));
  return path.join(dir, name);
}

const EXPECTED_TABLES = [
  'users', 'sessions', 'login_attempts', 'servers', 'server_members', 'roles',
  'role_members', 'channel_categories', 'channels', 'channel_overwrites', 'invites',
  'messages', 'attachments', 'reactions', 'dm_channels', 'dm_participants',
  'dm_messages', 'dm_attachments', 'dm_reactions', 'read_states', 'voice_states',
  'notifications', 'friendships', 'bans', 'timeouts', 'moderation_logs',
  'audit_logs', 'user_settings',
];

test('migrations apply and are idempotent', () => {
  const db = openDatabase(tempDbPath('a.db'));
  const first = migrate(db);
  const second = migrate(db);
  assert.equal(second, first, 're-running migrations must not add rows');
  assert.equal(first, migrations.length, 'all migrations recorded');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => r.name);
  for (const expected of EXPECTED_TABLES) {
    assert.ok(tables.includes(expected), `missing table: ${expected}`);
  }
  db.close();
});

test('critical indexes exist', () => {
  const db = openDatabase(tempDbPath('idx.db'));
  migrate(db);
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
    .all()
    .map((r) => r.name);
  for (const expected of ['idx_messages_channel_time', 'idx_sessions_user', 'idx_notifications_user']) {
    assert.ok(indexes.includes(expected), `missing index: ${expected}`);
  }
  db.close();
});

test('foreign keys are enforced', () => {
  const db = openDatabase(tempDbPath('b.db'));
  migrate(db);
  assert.throws(() => {
    db.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, device_name, created_at, last_seen_at, expires_at)
       VALUES ('s1', 'nope', 'h', 'd', 0, 0, 0)`
    ).run();
  }, 'inserting a session for a nonexistent user must fail');
  db.close();
});

test('username uniqueness is case-insensitive', () => {
  const db = openDatabase(tempDbPath('c.db'));
  migrate(db);
  const insert = db.prepare(
    `INSERT INTO users (id, username, display_name, email, password_hash, created_at)
     VALUES (?, ?, ?, ?, ?, 0)`
  );
  insert.run('u1', 'alice_dev', 'Alice', 'a@e.com', 'h');
  assert.throws(() => insert.run('u2', 'Alice_Dev', 'X', 'x@e.com', 'h'));
  db.close();
});

test('sessions persist across database reopen', () => {
  const dbPath = tempDbPath('d.db');
  const db = openDatabase(dbPath);
  migrate(db);
  db.prepare(
    `INSERT INTO users (id, username, display_name, email, password_hash, created_at)
     VALUES ('u1', 'persist_dev', 'Persist', 'p@e.com', 'h', 0)`
  ).run();
  const { token } = sessions.createSession(db, 'u1', 'dev-machine', '127.0.0.1');
  db.close();

  const db2 = openDatabase(dbPath);
  migrate(db2);
  const valid = sessions.validateSession(db2, token);
  assert.ok(valid, 'session token must survive a database reopen');
  assert.equal(valid.user.username, 'persist_dev');
  const invalid = sessions.validateSession(db2, 'not-a-real-token');
  assert.equal(invalid, null);
  db2.close();
});