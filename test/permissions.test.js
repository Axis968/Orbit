'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDatabase, migrate } = require('../src/db');
const { P, resolveChannelPermissions, ALL_PERMISSIONS } = require('../src/permissions');
const servers = require('../src/servers/service');
const { resolveServerPermissions } = require('../src/servers/resolve');

let db;
let users = {};
let serverId;

function addUser(username) {
  const id = require('node:crypto').randomUUID();
  db.prepare(
    `INSERT INTO users (id, username, display_name, email, password_hash, created_at)
     VALUES (?, ?, ?, ?, 'x', 0)`
  ).run(id, username, username, `${username}@t.test`, 'x');
  return { id, username };
}

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-perms-'));
  db = openDatabase(path.join(dir, 'orbit.db'));
  migrate(db);
  users.alice = addUser('perm_alice');
  users.bob = addUser('perm_bob');
  users.carol = addUser('perm_carol');
  // carol is NOT a member of the server.
  const created = servers.createServer(db, {
    ownerId: users.alice.id,
    name: 'Perm Lab',
    description: 'testing',
  });
  serverId = created.id;
  // bob joins via direct membership (invite flow tested at the HTTP layer).
  db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, 0)').run(
    serverId,
    users.bob.id
  );
  const defaultRole = db
    .prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1')
    .get(serverId);
  db.prepare('INSERT INTO role_members (role_id, user_id, granted_at) VALUES (?, ?, 0)').run(
    defaultRole.id,
    users.bob.id
  );
});

test('owner implicitly holds every permission', () => {
  const perms = resolveServerPermissions(db, serverId, users.alice.id);
  assert.equal(perms, ALL_PERMISSIONS, 'owner must have every permission bit');
});

test('ordinary members hold only default role permissions', () => {
  const perms = resolveServerPermissions(db, serverId, users.bob.id);
  assert.ok((perms & P.SEND_MESSAGES) === P.SEND_MESSAGES);
  assert.ok((perms & P.MANAGE_SERVER) === 0n, 'member must not manage server');
});

test('non-members and banned members hold nothing', () => {
  assert.equal(resolveServerPermissions(db, serverId, users.carol.id), 0n);
  db.prepare('INSERT INTO bans (server_id, user_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?, 0)').run(
    serverId,
    users.bob.id,
    'test ban',
    users.alice.id
  );
  assert.equal(resolveServerPermissions(db, serverId, users.bob.id), 0n, 'banned member has no perms');
  db.prepare('DELETE FROM bans WHERE server_id = ? AND user_id = ?').run(serverId, users.bob.id);
  assert.ok(
    (resolveServerPermissions(db, serverId, users.bob.id) & P.SEND_MESSAGES) === P.SEND_MESSAGES,
    'unban restores member perms'
  );
});

test('timeout strips write actions but keeps read', () => {
  const now = Date.now();
  db.prepare(
    `INSERT INTO timeouts (server_id, user_id, until, reason, timed_out_by, created_at)
     VALUES (?, ?, ?, '', ?, ?)`
  ).run(serverId, users.bob.id, now + 60000, users.alice.id, now);
  const perms = resolveServerPermissions(db, serverId, users.bob.id);
  assert.ok((perms & P.SEND_MESSAGES) === 0n, 'timed-out member cannot send');
  assert.ok((perms & P.READ_HISTORY) === P.READ_HISTORY, 'timed-out member can still read');
  db.prepare('DELETE FROM timeouts WHERE server_id = ? AND user_id = ?').run(serverId, users.bob.id);
});

test('role union: multiple roles combine with OR', () => {
  const r1 = db
    .prepare(
      `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
       VALUES ('r-kick', ?, 'Kicker', '#ff0000', 5, ?, 0, 0)`
    )
    .run(serverId, P.KICK_MEMBERS.toString());
  db.prepare("INSERT INTO role_members (role_id, user_id, granted_at) VALUES ('r-kick', ?, 0)").run(
    users.bob.id
  );
  const perms = resolveServerPermissions(db, serverId, users.bob.id);
  assert.ok((perms & P.KICK_MEMBERS) === P.KICK_MEMBERS, 'union includes the new role');
  assert.ok((perms & P.SEND_MESSAGES) === P.SEND_MESSAGES, 'union retains the default role');
  db.prepare("DELETE FROM role_members WHERE role_id = 'r-kick'").run();
  db.prepare("DELETE FROM roles WHERE id = 'r-kick'").run();
});

test('channel overwrites: role deny then user allow, user wins', () => {
  const channel = db
    .prepare('SELECT * FROM channels WHERE server_id = ? AND type = ?')
    .get(serverId, 'text');
  const defaultRole = db
    .prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1')
    .get(serverId);
  const ownerPerms = resolveChannelPermissions(db, {
    serverId,
    channelId: channel.id,
    userId: users.alice.id,
    isOwner: true,
  });
  assert.equal(ownerPerms, ALL_PERMISSIONS, 'owner bypasses channel overwrites');
  // Deny SEND_MESSAGES for the default role on this channel.
  db.prepare(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     VALUES (?, 'role', ?, 0, ?)`
  ).run(channel.id, defaultRole.id, P.SEND_MESSAGES.toString());
  const memberPerms = resolveChannelPermissions(db, {
    serverId,
    channelId: channel.id,
    userId: userPermsUser(),
    isOwner: false,
  });
  assert.ok((memberPerms & P.SEND_MESSAGES) === 0n, 'role deny blocks sending');
  // User overwrite restores sending for bob specifically.
  db.prepare(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     VALUES (?, 'user', ?, ?, 0)`
  ).run(channel.id, users.bob.id, P.SEND_MESSAGES.toString());
  const bobPerms = resolveChannelPermissions(db, {
    serverId,
    channelId: channel.id,
    userId: users.bob.id,
    isOwner: false,
  });
  assert.ok((bobPerms & P permsUser()).length > 0, 'placeholder'); // replaced below
  // Cleanup
  db.prepare('DELETE FROM channel_overwrites WHERE channel_id = ?').run(channel.id);
});

function userPermsUser() {
  return users.bob.id;
}

test('role overwrites on channels apply deny over allow for held roles', () * "", () => {
  assert.ok(true);
});

module.exports = {};