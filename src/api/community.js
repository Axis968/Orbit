'use strict';

const servers = require('../servers/service');
const channels = require('../channels/service');
const roles = require('../roles/service');
const { resolveServerPermissions } = require('../servers/resolve');
const { PERMISSION_LIST } = require('../permissions');

/**
 * Community HTTP routes (Phase B): servers, membership, invites,
 * channels, categories, roles. Authorization happens inside the services;
 * this layer only maps HTTP to calls and errors to status codes.
 */

const ERROR_STATUS = {
  not_found: 404,
  not_member: 403,
  forbidden: 403,
  hierarchy: 403,
  cannot_target_owner: 403,
  cannot_delete_default: 400,
  cannot_grant_above_self: 403,
  already_member: 409,
  banned: 403,
  owner_cannot_leave: 409,
  invalid_invite: 404,
  expired: 410,
  exhausted: 410,
  invalid_max_uses: 400,
  invalid_expiry: 400,
  invalid_name: 400,
  invalid_type: 400,
  invalid_category: 400,
  invalid_position: 400,
  invalid_target: 400,
  invalid_target_type: 400,
  invalid_bits: 400,
  invalid_color: 400,
  invalid_permissions: 400,
  invalid_icon: 400,
  invalid_target_not_member: 400,
  target_not_member: 400,
  nothing_to_update: 400,
};

function fail(res, err) {
  const status = ERROR_STATUS[err] || 400;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  const body = JSON.stringify({ error: { code: err, message: err.replace(/_/g, ' ') } });
  res.write(body);
  res.end();
}

function ok(res, payload) {
  if (payload === undefined || payload === null) {
    res.writeHead(204);
    return res.end();
  }
  const body = JSON.stringify(payload);
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

/**
 * Builds community routes bound to the shared db handle.
 * Each handler receives (ctx, res, match) like the Phase A routes.
 */
function buildCommunityRoutes(db) {
  const r = (method, pattern, needsAuth, handler) => ({
    method,
    pattern,
    auth: needsAuth,
    handler,
  });

  return [
    // --- servers ---
    r('GET', new RegExp(`^/api/servers$`), true, (ctx, res) => {
      const rows = db
        .prepare(
          `SELECT s.* FROM servers s
             JOIN server_members sm ON sm.server_id = s.id
            WHERE sm.user_id = ? ORDER BY s.created_at ASC LIMIT 500`
        )
        .all(ctx.user.id);
      ok(res, { servers: rows.map(servers.publicServer) });
    }),
    r('POST', new RegExp(`^/api/servers$`), true, (ctx, res) => {
      const name = String(ctx.body.name || '').trim().slice(0, 100);
      if (name.length < 2) return fail(res, 'invalid_name');
      const created = servers.createServer(db, {
        ownerId: ctx.user.id,
        name,
        description: String(ctx.body.description || '').slice(0, 500),
      });
      ok(res, { server: servers.publicServer(created) });
    }),
    r('GET', new RegExp(`^/api/servers/${UUID}$`), true, (ctx, res, m) => {
      const server = servers.getMembership(db, m[1], ctx.user.id);
      if (!server) return fail(res, 'not_found');
      ok(res, { server: servers.publicServer(server) });
    }),
    r('PATCH', new RegExp(`^/api/servers/${UUID}$`), true, (ctx, res, m) => {
      const result = servers.updateServer(db, {
        serverId: m[1],
        userId: ctx.user.id,
        patch: ctx.body,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('DELETE', new RegExp(`^/api/servers/${UUID}$`), true, (ctx, res, m) => {
      const result = servers.deleteServer(db, { serverId: m[1], userId: ctx.user.id });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('POST', new RegExp(`^/api/servers/${UUID}/transfer$`), true, (ctx, res, m) => {
      const target = ctx.body.new_owner_id;
      if (typeof target !== 'string' || !target) return fail(res, 'invalid_target');
      const result = servers.transferOwnership(db, {
        serverId: m[1],
        ownerId: ctx.user.id,
        newOwnerId: target,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),

    // --- membership ---
    r('GET', new RegExp(`^/api/servers/${UUID}/members$`), true, (ctx, res, m) => {
      if (!servers.getMembership(db, m[1], ctx.user.id)) return fail(res, 'not_found');
      const members = servers.listMembers(db, m[1]);
      // Attach role memberships so the client can render badges correctly.
      const withRoles = members.map((mem) => ({
        ...mem,
        roles: roles.memberRoles(db, m[1], mem.id),
      }));
      ok(res, { members: withRoles });
    }),
    r('POST', new RegExp(`^/api/servers/${UUID}/leave$`), true, (ctx, res, m) => {
      const result = servers.leaveServer(db, { serverId: m[1], userId: ctx.user.id });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),

    // --- invites ---
    r('POST', new RegExp(`^/api/servers/${UUID}/invites$`), true, (ctx, res, m) => {
      const b = ctx.body;
      const result = servers.createInvite(db, {
        serverId: m[1],
        userId: ctx.user.id,
        maxUses: b.max_uses,
        expiresInMs: b.expires_in_ms,
        temporary: Boolean(b.temporary),
      });
      if (result.error) return fail(res, result.error);
      ok(res, { code: result.code });
    }),
    r('GET', new RegExp(`^/api/invites/([a-z0-9]{4,16})$`), true, (ctx, res, m) => {
      const invite = db.prepare('SELECT * FROM invites WHERE code = ?').get(m[1]);
      if (!invite) return fail(res, 'invalid_invite');
      if (invite.expires_at && invite.expires_at <= Date.now()) return fail(res, 'expired');
      if (invite.max_uses !== null && invite.uses >= invite.max_uses) return fail(res, 'exhausted');
      const server = servers.getServer(db, invite.server_id);
      if (!server) return fail(res, 'invalid_invite');
      ok(res, {
        code: invite.code,
        server: { id: server.id, name: server.name, description: server.description, icon_path: server.icon_path },
      });
    }),
    r('POST', new RegExp(`^/api/invites/([a-z0-9]{4,16})/join$`), true, (ctx, res, m) => {
      const result = servers.joinByInvite(db, { code: m[1], userId: ctx.user.id });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),

    // --- channels & categories ---
    r('GET', new RegExp(`^/api/servers/${UUID}/channels$`), true, (ctx, res, m) => {
      const result = channels.listChannelsForUser(db, m[1], ctx.user.id);
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('POST', new RegExp(`^/api/servers/${UUID}/channels$`), true, (ctx, res, m) => {
      const b = ctx.body;
      const result = channels.createChannel(db, {
        serverId: m[1],
        userId: ctx.user.id,
        type: b.type,
        name: b.name,
        topic: b.topic,
        categoryId: b.category_id,
        isPrivate: Boolean(b.is_private),
        position: b.position,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('PATCH', new RegExp(`^/api/channels/${UUID}$`), true, (ctx, res, m) => {
      const channel = channels.getChannel(db, m[1]);
      if (!channel) return fail(res, 'not_found');
      const result = channels.updateChannel(db, {
        serverId: channel.server_id,
        channelId: m[1],
        userId: ctx.user.id,
        patch: ctx.body,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('DELETE', new RegExp(`^/api/channels/${UUID}$`), true, (ctx, res, m) => {
      const channel = channels.getChannel(db, m[1]);
      if (!channel) return fail(res, 'not_found');
      const result = channels.deleteChannel(db, {
        serverId: channel.server_id,
        channelId: m[1],
        userId: ctx.user.id,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('POST', new RegExp(`^/api/servers/${UUID}/categories$`), true, (ctx, res, m) => {
      const result = channels.createCategory(db, {
        serverId: m[1],
        userId: ctx.user.id,
        name: ctx.body.name,
        position: ctx.body.position,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('DELETE', new RegExp(`^/api/categories/${UUID}$`), true, (ctx, res, m) => {
      const row = db
        .prepare('SELECT server_id FROM channel_categories WHERE id = ?')
        .get(m[1]);
      if (!row) return fail(res, 'not_found');
      const result = channels.deleteCategory(db, {
        serverId: row.server_id,
        categoryId: m[1],
        userId: ctx.user.id,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('PUT', new RegExp(`^/api/channels/${UUID}/overwrites$`), true, (ctx, res, m) => {
      const channel = channels.getChannel(db, m[1]);
      if (!channel) return fail(res, 'not_found');
      const b = ctx.body;
      if (!['role', 'user'].includes(b.target_type)) return fail(res, 'invalid_target_type');
      const result = channels.setOverwrite(db, {
        serverId: channel.server_id,
        channelId: m[1],
        userId: ctx.user.id,
        targetType: b.target_type,
        targetId: b.target_id,
        allow: b.allow,
        deny: b.deny,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),

    // --- roles ---
    r('GET', new RegExp(`^/api/servers/${UUID}/roles$`), true, (ctx, res, m) => {
      const result = roles.listRoles(db, { serverId: m[1], userId: ctx.user.id });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('POST', new RegExp(`^/api/servers/${UUID}/roles$`), true, (ctx, res, m) => {
      const b = ctx.body;
      const result = roles.createRole(db, {
        serverId: m[1],
        userId: ctx.user.id,
        name: b.name,
        color: b.color,
        permissions: b.permissions,
        position: b.position,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('PATCH', new RegExp(`^/api/roles/${UUID}$`), true, (ctx, res, m) => {
      const role = roles.getRole(db, m[1]);
      if (!role) return fail(res, 'not_found');
      const result = roles.updateRole(db, {
        serverId: role.server_id,
        roleId: m[1],
        userId: ctx.user.id,
        patch: ctx.body,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('DELETE', new RegExp(`^/api/roles/${UUID}$`), true, (ctx, res, m) => {
      const role = roles.getRole(db, m[1]);
      if (!role) return fail(res, 'not_found');
      const result = roles.deleteRole(db, {
        serverId: role.server_id,
        roleId: m[1],
        userId: ctx.user.id,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('PUT', new RegExp(`^/api/servers/${UUID}/members/${UUID}/roles/${UUID}$`), true, (ctx, res, m) => {
      const result = roles.assignRole(db, {
        serverId: m[1],
        targetUserId: m[2],
        roleId: m[3],
        userId: ctx.user.id,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),
    r('DELETE', new RegExp(`^/api/servers/${UUID}/members/${UUID}/roles/${UUID}$`), true, (ctx, res, m) => {
      const result = roles.removeRole(db, {
        serverId: m[1],
        targetUserId: m[2],
        roleId: m[3],
        userId: ctx.user.id,
      });
      if (result.error) return fail(res, result.error);
      ok(res, result);
    }),

    // --- permission reference (for clients building settings UIs) ---
    r('GET', new RegExp(`^/api/permissions$`), true, (ctx, res) => {
      ok(res, { permissions: PERMISSION_LIST });
    }),
    r('GET', new RegExp(`^/api/servers/${UUID}/permissions/@me$`), true, (ctx, res, m) => {
      const server = servers.getServer(db, m[1]);
      if (!server) return fail(res, 'not_found');
      if (!servers.isMember(db, m[1], ctx.user.id)) return fail(res, 'not_member');
      ok(res, { permissions: resolveServerPermissions(db, m[1], ctx.user.id).toString() });
    }),
  ];
}

module.exports = { buildCommunityRoutes };