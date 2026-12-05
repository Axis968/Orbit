'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createApiServer } = require('../src/api/server');

let base;
let db;
let server;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-community-'));
  const api = await createApiServer({
    dbPath: path.join(dir, 'orbit.db'),
    limits: { register: 1000, login: 1000 },
  });
  server = api.server;
  db = api.db;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function call(method, route, { token, body } = {}) {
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

async function makeUser(prefix) {
  const r = await call('POST', '/api/auth/register', {
    body: {
      username: prefix + '_' + Math.random().toString(36).slice(2, 8),
      email: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
      password: 'long-test-password-123',
    },
  });
  assert.equal(r.status, 201);
  return { token: r.json.token, user: r.json.user };
}

test('full community lifecycle: create server → invite → join → roles → channels', async () => {
  const owner = await makeUser('owner');
  const member = await makeUser('member');
  const outsider = await makeUser('outsider');

  // --- create server ---
  let r = await call('POST', '/api/servers', {
    token: owner.token,
    body: { name: 'Orbit HQ', description: 'the mothership' },
  });
  assert.equal(r.status, 200);
  const serverId = r.json.server.id;
  assert.equal(r.json.server.name, 'Orbit HQ');
  assert.equal(r.json.server.owner_id, owner.user.id);

  // --- default channels and roles exist ---
  r = await call('GET', `/api/servers/${serverId}/channels`, { token: owner.token });
  assert.equal(r.status, 200);
  assert.ok(r.json.channels.length >= 2, 'default general text + voice channels exist');
  assert.ok(r.json.channels.some((c) => c.type === 'text' && c.name === 'general'));
  assert.ok(r.json.channels.some((c) => c.type === 'voice' && c.name === 'General'));
  const generalId = r.json.channels.find((c) => c.name === 'general').id;

  r = await call('GET', `/api/servers/${serverId}/roles`, { token: owner.token });
  assert.equal(r.status, 200);
  assert.ok(r.json.roles.some((role) => role.is_default), 'default Member role exists');

  // --- outsiders cannot see the server ---
  r = await call('GET', `/api/servers/${serverId}`, { token: outsider.token });
  assert.equal(r.status, 403, 'non-member gets a safe 403, not the server data');

  // --- invite creation requires membership ---
  r = await call('POST', `/api/servers/${serverId}/invites`, {
    token: outsider.token,
    body: {},
  });
  assert.equal(r.status, 403);

  // --- owner creates an invite ---
  r = await call('POST', `/api/servers/${serverId}/invites`, {
    token: owner.token,
    body: { max_uses: 1, expires_in_ms: 3600000 },
  });
  assert.equal(r.status, 200);
  const code = r.json.code;

  // --- invite preview works for any authenticated user ---
  r = await call('GET', `/api/invites/${code}`, { token: member.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.server.name, 'Orbit HQ');

  // --- join via invite ---
  r = await call('POST', `/api/invites/${code}/join`, { token: member.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.server.id, serverId);

  // --- a one-use invite is exhausted after use ---
  r = await call('POST', `/api/invites/${code}/join`, { token: outsider.token });
  assert.equal(r.status, 410, 'exhausted invite is gone');

  // --- joined member gets default role permissions ---
  r = await call('GET', `/api/servers/${serverId}/permissions/@me`, { token: member.token });
  assert.equal(r.status, 200);
  assert.ok(BigInt(r.json.permissions) !== 0n, 'member holds default permissions');

  // --- member list ---
  r = await call('GET', `/api/servers/${serverId}/members`, { token: owner.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.members.length, 2);
  assert.ok(r.json.members.every((m) => Array.isArray(m.roles)));

  // --- roles: owner creates Moderator with KICK_MEMBERS ---
  r = await call('POST', `/api/servers/${serverId}/roles`, {
    token: owner.token,
    body: { name: 'Moderator', color: '#7c5cff', permissions: '8' /* KICK_MEMBERS = 1<<3 */ },
  });
  assert.equal(r.status, 200);
  const modRoleId = r.json.role.id;

  // --- member cannot create roles (no MANAGE_ROLES) ---
  r = await call('POST', `/api/servers/${serverId}/roles`, {
    token: member.token,
    body: { name: 'Sneaky', permissions: '0' },
  });
  assert.equal(r.status, 403);

  // --- assign the role to the member ---
  r = await call(
    'PUT',
    `/api/servers/${serverId}/members/${member.user.id}/roles/${modRoleId}`,
    { token: owner.token, body: {} }
  );
  assert.equal(r.status, 200);

  // --- member (now Moderator) still cannot manage roles ---
  r = await call('POST', `/api/servers/${serverId}/roles`, {
    token: member.token,
    body: { name: 'Also Sneaky', permissions: '0' },
  });
  assert.equal(r.status, 403, 'KICK_MEMBERS does not imply MANAGE_ROLES');

  // --- channels: member cannot create ---
  r = await call('POST', `/api/servers/${serverId}/channels`, {
    token: member.token,
    body: { type: 'text', name: 'member-forge' },
  });
  assert.equal(r.status, 403);

  // --- owner creates a category and channel ---
  r = await call('POST', `/api/servers/${serverId}/categories`, {
    token: owner.token,
    body: { name: 'Staff Area', position: 1 },
  });
  assert.equal(r.status, 200);
  const categoryId = r.json.category.id;

  r = await call('POST', `/api/servers/${serverId}/channels`, {
    token: owner.token,
    body: { type: 'text', name: 'staff-only', category_id: categoryId, is_private: true },
  });
  assert.equal(r.status, 200);
  const privateChannelId = r.json.channel.id;

  // --- deny VIEW_CHANNELS for the default role on the private channel ---
  const r2 = await call('GET', `/api/permissions`, { token: owner.token });
  assert.equal(r2.status, 200);
  const viewBit = r2.json.permissions.find((p) => p.name === 'VIEW_CHANNELS').bit;
  r = await call('PUT', `/api/channels/${privateChannelId}/overwrites`, {
    token: owner.token,
    body: {
      target_type: 'role',
      target_id: (await call('GET', `/api/servers/${serverId}/roles`, { token: owner.token }))
        .json.roles.find((role) => role.is_default).id,
      allow: '0',
      deny: viewBit,
    },
  });
  assert.equal(r.status, 200);

  // --- member cannot see the private channel ---
  r = await call('GET', `/api/servers/${serverId}/channels`, { token: member.token });
  assert.equal(r.status, 200);
  assert.ok(
    !r.json.channels.some((c) => c.id === privateChannelId),
    'private channel is hidden from members without access'
  );
  // --- owner still sees it ---
  r = await call('GET', `/api/servers/${serverId}/channels`, { token: owner.token });
  assert.ok(r.json.channels.some((c) => c.id === privateChannelId));

  // --- channel edit + reorder ---
  r = await call('PATCH', `/api/channels/${privateChannelId}`, {
    token: owner.token,
    body: { topic: 'staff business', position: 0 },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.channel.topic, 'staff business');

  // --- hierarchy: promoted member cannot manage the role that empowered them ---
  r = await call('PATCH', `/api/roles/${modRoleId}`, {
    token: member.token,
    body: { name: 'Hijacked' },
  });
  assert.equal(r.status, 403, 'cannot edit a role at/above your own highest position');

  // --- ownership transfer ---
  r = await call('POST', `/api/servers/${serverId}/transfer`, {
    token: owner.token,
    body: { new_owner_id: member.user.id },
  });
  assert.equal(r.status, 200);
  r = await call('GET', `/api/servers/${serverId}`, { token: member.token });
  assert.equal(r.json.server.owner_id, member.user.id);
  // New owner now has all permissions; old owner is a regular member.
  r = await call('GET', `/api/servers/${serverId}/permissions/@me`, { token: owner.token });
  const oldOwnerPerms = BigInt(r.json.permissions);
  assert.equal(
    oldOwnerPerms & BigInt('2' /* MANAGE_CHANNELS = 1<<1 */),
    0n,
    'old owner loses management permissions after transfer'
  );

  // --- leave + delete ---
  r = await call('POST', `/api/servers/${serverId}/leave`, { token: owner.token });
  assert.equal(r.status, 200);
  r = await call('POST', `/api/servers/${serverId}/leave`, { token: member.token });
  assert.equal(r.status, 409, 'owner cannot leave without transferring or deleting');
  r = await call('DELETE', `/api/servers/${serverId}`, { token: member.token });
  assert.equal(r.status, 200, 'new owner deletes the server');
  r = await call('GET', `/api/servers/${serverId}`, { token: member.token });
  assert.equal(r.status, 404);
});

test('server discovery list reflects membership', async () => {
  const u = await makeUser('list');
  let r = await call('GET', '/api/servers', { token: u.token });
  assert.equal(r.status, 200);
  assert.equal(r.json.servers.length, 0);
  r = await call('POST', '/api/servers', { token: u.token, body: { name: 'Solo Club' } });
  assert.equal(r.status, 200);
  r = await call('GET', '/api/servers', { token: u.token });
  assert.equal(r.json.servers.length, 1);
  assert.equal(r.json.servers[0].name, 'Solo Club');
});

test('unauthenticated community access is rejected', async () => {
  let r = await call('GET', '/api/servers');
  assert.equal(r.status, 401);
  r = await call('GET', '/api/permissions');
  assert.equal(r.status, 401);
});