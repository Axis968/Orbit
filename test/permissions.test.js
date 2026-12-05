'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { openDatabase, migrate } = require('../src/db');
const { P, resolveChannelPermissions, ALL_PERMISSIONS } = require('../src/permissions');
const servers = require('../src/servers/service');
const { resolveServerPermissions } = require('../src/servers/resolve');

let db;
let users = {};
let serverId;
let defaultRoleId;
let textChannelId;

function addUser(username) {
  const id = crypto.randomUUID();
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
  const created = servers.createServer(db, {
    ownerId: users.alice.id,
    name: 'Perm Lab',
    description: 'testing',
  });
  serverId = created.id;
  // bob is a member; carol is not.
  db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, 0)').run(
    serverId,
    users.bob.id
  );
  defaultRoleId = db
    .prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1')
    .get(serverId).id;
  db.prepare('INSERT INTO role_members (role_id, user_id, granted_at) VALUES (?, ?, 0)').run(
    defaultRoleId,
    users.bob.id
  );
  textChannelId = db
    .prepare("SELECT id FROM channels WHERE server_id = ? AND type = 'text'")
    .get(serverId).id;
});

test('owner implicitly holds every permission', () => {
  const perms = resolveServerPermissions(db, serverId, users.alice.id);
  assert.equal(perms, ALL_PERMISSIONS, 'owner must have every permission bit');
});

test('ordinary members hold only default role permissions', () => {
  const perms = resolveServerPermissions(db, serverId, users.bob.id);
  assert.ok((perms & P.SEND_MESSAGES) === P.SEND_MESSAGES);
  assert.equal(perms & P.MANAGE_SERVER, 0n, 'member must not manage server');
});

test('non-members and banned members hold nothing', () => {
  assert.equal(resolveServerPermissions(db, serverId, users.carol.id), 0n);
  db.prepare(
    'INSERT INTO bans (server_id, user_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?, 0)'
  ).run(serverId, users.bob.id, 'test ban', users.alice.id);
  assert.equal(
    resolveServerPermissions(db, serverId, users.bob.id),
    0n,
    'banned member has no perms'
  );
  db.prepare('DELETE FROM bans WHERE server_id = ? AND user_id = ?').run(serverId, users.bob.id);
  assert.equal(
    resolveServerPermissions(db, serverId, users.bob.id) & P.SEND_MESSAGES,
    P.SEND_MESSAGES,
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
  assert.equal(perms & P.SEND_MESSAGES, 0n, 'timed-out member cannot send');
  assert.equal(perms & P.READ_HISTORY, P.READ_HISTORY, 'timed-out member can still read');
  db.prepare('DELETE FROM timeouts WHERE server_id = ? AND user_id = ?').run(serverId, users.bob.id);
});

test('role union: multiple roles combine with OR', () => {
  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
     VALUES ('r-kick', ?, 'Kicker', '#ff0000', 5, ?, 0, 0)`
  ).run(serverId, P.KICK_MEMBERS.toString());
  db.prepare("INSERT INTO role_members (role_id, user_id, granted_at) VALUES ('r-kick', ?, 0)").run(
    users.bob.id
  );
  const perms = resolveServerPermissions(db, serverId, users.bob.id);
  assert.equal(perms & P.KICK_MEMBERS, P.KICK_MEMBERS, 'union includes the new role');
  assert.equal(perms & P.SEND_MESSAGES, P.SEND_MESSAGES, 'union retains the default role');
  db.prepare("DELETE FROM role_members WHERE role_id = 'r-kick'").run();
  db.prepare("DELETE FROM roles WHERE id = 'r-kick'").run();
});

test('channel overwrite resolution: owner bypass, role deny, user allow wins', () => {
  const ownerPerms = resolveChannelPermissions(db, {
    serverId,
    channelId: textChannelId,
    userId: users.alice.id,
    isOwner: true,
  });
  assert.equal(ownerPerms, ALL_PERMISSIONS, 'owner bypasses channel overwrites');

  // 1. Baseline: bob can send.
  const base = resolveChannelPermissions(db, {
    serverId,
    channelId: textChannelId,
    userId: users.bob.id,
    isOwner: false,
  });
  assert.equal(base & P.SEND_MESSAGES, P.SEND_MESSAGES);

  // 2. Role overwrite denies sending for the default role.
  db.prepare(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     VALUES (?, 'role', ?, 0, ?)`
  ).run(textChannelId, defaultRoleId, P.SEND_MESSAGES.toString());
  const denied = resolveChannelPermissions(db, {
    serverId,
    channelId: textChannelId,
    userId: users.bob.id,
    isOwner: false,
  });
  assert.equal(denied & P.SEND_MESSAGES, 0n, 'role deny blocks sending');

  // 3. User overwrite allows sending for bob specifically — user beats role.
  db.prepare(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     VALUES (?, 'user', ?, ?, 0)`
  ).run(textChannelId, users.bob.id, P.SEND_MESSAGES.toString());
  const userAllowed = resolveChannelPermissions(db, {
    serverId,
    channelId: textChannelId,
    userId: users.bob.id,
    isOwner: false,
  });
  assert.equal(userAllowed & P.SEND_MESSAGES, P.SEND_MESSAGES, 'user allow beats role deny');

  // 4. Role overwrites never affect someone who does not hold the role.
  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
     VALUES ('r-other', ?, 'Other', '#00ff00', 3, 0, 0, 0)`
  ).run(serverId);
  db.prepare(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     VALUES (?, 'role', 'r-other', ?, ?)`
  ).run(textChannelId, P.MENTION_EVERYONE.toString(), P.ADD_REACTIONS.toString());
  const unaffected = resolveChannelPermissions(db, {
    serverId,
    channelId: textChannelId,
    userId: users.bob.id,
    isOwner: false,
  });
  assert.equal(
    unaffected & P.ADD_REACTIONS,
    P.ADD_REACTIONS,
    'overwrite for an unheld role is ignored'
  );
  assert.equal(
    unaffected & P.MENTION_EVERYONE,
    0n,
    'unheld-role allow grants nothing to bob'
  );
  db.prepare('DELETE FROM channel_overwrites WHERE channel_id = ?').run(textChannelId);
  db.prepare("DELETE FROM roles WHERE id = 'r-other'").run();
});

test('role hierarchy: cannot assign or manage roles at/above your own position', () => {
  // alice (owner) creates a high role and grants bob MANAGE_ROLES via a lower role.
  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
     VALUES ('r-admin', ?, 'Admins', '#ffaa00', 9, ?, 0, 0)`
  ).run(serverId, (P.MANAGE_ROLES | P.KICK_MEMBERS).toString());
  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
     VALUES ('r-mod', ?, 'Mods', '#00aaff', 4, ?, 0, 0)`
  ).run(serverId, P.MANAGE_ROLES.toString());
  db.prepare("INSERT INTO role_members (role_id, user_id, granted_at) VALUES ('r-mod', ?, 0)").run(
    users.bob.id
  );

  // Bob (highest position 4) may not assign r-admin (position 9 >= 4).
  const roles = require('../src/roles/service');
  const denied = roles.assignRole(db, {
    serverId,
    roleId: 'r-admin',
    targetUserId: users.carol.id,
    userId: users.bob.id,
  });
  assert.equal(denied.error, 'target_not_member', 'carol is not a member');

  // Make carol a member, then retry the hierarchy check.
  db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, 0)').run(
    serverId,
    users.carol.id
  );
  const hierarchy = roles.assignRole(db, {
    serverId,
    roleId: 'r-admin',
    targetUserId: users.carol.id,
    userId: users.bob.id,
  });
  assert.equal(hierarchy.error, 'hierarchy', 'cannot assign a role above your own');

  // Owner can do it.
  const ownerAssign = roles.assignRole(db, {
    serverId,
    roleId: 'r-admin',
    targetUserId: users.carol.id,
    userId: users.alice.id,
  });
  assert.ok(!ownerAssign.error, 'owner assignment succeeds');
  assert.ok(
    (resolveServerPermissions(db, serverId, users.carol.id) & P.KICK_MEMBERS) === P.KICK_MEMBERS,
    'carol now holds r-admin permissions'
  );

  // Bob cannot delete r-admin (position >= his).
  const delDenied = roles.deleteRole(db, {
    serverId,
    roleId: 'r-admin',
    userId: users.bob.id,
  });
  assert.equal(delDenied.error, 'hierarchy', 'cannot delete a role at/above your own');

  // Cleanup.
  db.prepare("DELETE FROM role_members WHERE role_id = 'r-admin'").run();
  db.prepare("DELETE FROM role_members WHERE role_id = 'r-mod'").run();
  db.prepare("DELETE FROM roles WHERE id IN ('r-admin','r-mod')").run();
});

test('cannot grant permissions you do not personally hold', () => {
  const roles = require('../src/roles/service');
  // bob has MANAGE_ROLES (via r-mod from the previous test) but not MANAGE_SERVER.
  db.prepare(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
     VALUES ('r-mod2', ?, 'Mods2', '#00aaff', 4, ?, 0, 0)`
  ).run(serverId, P.MANAGE_ROLES.toString());
  db.prepare("INSERT INTO role_members (role_id, user_id, granted_at) VALUES ('r-mod2', ?, 0)").run(
    users.bob.id
  );
  const escalation = roles.createRole(db, {
    serverId,
    userId: users.bob.id,
    name: 'Sneaky',
    color: '#123456',
    permissions: P.MANAGE_SERVER.toString(),
    position: 1,
  });
  assert.equal(
    escalation.error,
    'cannot_grant_above_self',
    'a member cannot create a role granting MANAGE_SERVER'
  );
  db.prepare("DELETE FROM role_members WHERE role_id = 'r-mod2'").run();
  db.prepare("DELETE FROM roles WHERE id = 'r-mod2'").run();
});