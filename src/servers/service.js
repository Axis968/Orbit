'use strict';

const crypto = require('node:crypto');
const { P, ALL_PERMISSIONS, DEFAULT_MEMBER_PERMISSIONS } = require('../permissions');

/**
 * Server (community) service: creation, membership, invites, deletion.
 * Every authorization decision happens here, server-side.
 */

const INVITE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function newId() {
  return crypto.randomUUID();
}

function newInviteCode() {
  // 8 chars from an unambiguous alphabet, collision-checked by the caller.
  let code = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 8; i++) code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  return code;
}

function publicServer(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon_path: row.icon_path,
    owner_id: row.owner_id,
    created_at: row.created_at,
  };
}

/** Creates a server with an owner membership, default roles and channels. */
function createServer(db, { ownerId, name, description }) {
  const serverId = newId();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO servers (id, owner_id, name, description, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(serverId, ownerId, name, description || '', now);

    db.prepare(
      `INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)`
    ).run(serverId, ownerId, now);

    // Default member role: what ordinary members can do. Position 0.
    db.prepare(
      `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
       VALUES (?, ?, 'Member', '#b9bbbe', 0, ?, 1, ?)`
    ).run(newId(), serverId, DEFAULT_MEMBER_PERMISSIONS.toString(), now);

    // General text channel + default voice channel.
    db.prepare(
      `INSERT INTO channels (id, server_id, category_id, type, name, topic, position, is_private, created_at)
       VALUES (?, ?, NULL, 'text', 'general', '', 0, 0, ?)`
    ).run(newId(), serverId, now);
    db.prepare(
      `INSERT INTO channels (id, server_id, category_id, type, name, topic, position, is_private, created_at)
       VALUES (?, ?, NULL, 'voice', 'General', '', 1, 0, ?)`
    ).run(newId(), serverId, now);

    db.prepare(
      `INSERT INTO audit_logs (id, server_id, actor_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, 'server_create', 'server', ?, '{}', ?)`
    ).run(newId(), serverId, ownerId, serverId, now);
  });
  tx();
  return db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
}

/** Returns the server row, or null. */
function getServer(db, serverId) {
  return db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
}

/** True if the user is a member. */
function isMember(db, serverId, userId) {
  return (
    db
      .prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?')
      .get(serverId, userId) !== undefined
  );
}

/** Server row if the user is a member, otherwise null. */
function getMembership(db, serverId, userId) {
  const server = getServer(db, serverId);
  if (!server) return null;
  return isMember(db, serverId, userId) ? server : null;
}

/** Membership list with profile info. */
function listMembers(db, serverId) {
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar_path, u.custom_status, u.presence,
              sm.joined_at, sm.nickname
         FROM server_members sm
         JOIN users u ON u.id = sm.user_id
        WHERE sm.server_id = ?
          AND u.deleted_at IS NULL
        ORDER BY sm.joined_at ASC
        LIMIT 1000`
    )
    .all(serverId);
}

function isBanned(db, serverId, userId) {
  return (
    db.prepare('SELECT 1 FROM bans WHERE server_id = ? AND user_id = ?').get(serverId, userId) !==
    undefined
  );
}

/** Active timeout row or null. */
function activeTimeout(db, serverId, userId) {
  return db
    .prepare(
      'SELECT * FROM timeouts WHERE server_id = ? AND user_id = ? AND until > ?'
    )
    .get(serverId, userId, Date.now());
}

/**
 * Creates an invite. Requires CREATE_INVITES (owner implicitly has it).
 * Returns { code } or an error object.
 */
function createInvite(db, { serverId, userId, maxUses, expiresInMs, temporary }) {
  const server = getServer(db, serverId);
  if (!server) return { error: 'not_found' };
  if (!isMember(db, serverId, userId)) return { error: 'not_member' };
  const { resolveServerPermissions } = require('./resolve');
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.CREATE_INVITES)) return { error: 'forbidden' };
  if (maxUses !== undefined && maxUses !== null) {
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) {
      return { error: 'invalid_max_uses' };
    }
  }
  if (expiresInMs !== undefined && expiresInMs !== null) {
    if (!Number.isInteger(expiresInMs) || expiresInMs < 60000 || expiresInMs > 90 * 24 * 3600 * 1000) {
      return { error: 'invalid_expiry' };
    }
  }
  let code = newInviteCode();
  // Retry on the (astronomically unlikely) code collision.
  while (db.prepare('SELECT 1 FROM invites WHERE code = ?').get(code)) {
    code = newInviteCode();
  }
  const now = Date.now();
  db.prepare(
    `INSERT INTO invites (code, server_id, inviter_id, max_uses, uses, expires_at, temporary, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(
    code,
    serverId,
    userId,
    maxUses ?? null,
    expiresInMs ? now + expiresInMs : null,
    temporary ? 1 : 0,
    now
  );
  return { code };
}

/** Validates an invite and performs the join. Returns the server or an error. */
function joinByInvite(db, { code, userId }) {
  return db.transaction(() => {
    const invite = db.prepare('SELECT * FROM invites WHERE code = ?').get(String(code));
    if (!invite) return { error: 'invalid_invite' };
    const now = Date.now();
    if (invite.expires_at && invite.expires_at <= now) return { error: 'expired' };
    if (invite.max_uses !== null && invite.uses >= invite.max_uses) {
      return { error: 'exhausted' };
    }
    if (isMember(db, invite.server_id, userId)) return { error: 'already_member' };
    if (isBanned(db, invite.server_id, userId)) return { error: 'banned' };

    db.prepare('UPDATE invites SET uses = uses + 1 WHERE code = ?').run(String(code));
    db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)').run(
      invite.server_id,
      userId,
      now
    );
    // New members get the default role automatically.
    const defaultRole = db
      .prepare('SELECT id FROM roles WHERE server_id = ? AND is_default = 1')
      .get(invite.server_id);
    if (defaultRole) {
      db.prepare('INSERT INTO role_members (role_id, user_id, granted_at) VALUES (?, ?, ?)').run(
        defaultRole.id,
        userId,
        now
      );
    }
    const server = getServer(db, invite.server_id);
    return { server: publicServer(server) };
  })();
}

/** Member leaves; owners must transfer ownership or delete the server first. */
function leaveServer(db, { serverId, userId }) {
  const server = getServer(db, serverId);
  if (!server) return { error: 'not_found' };
  if (!isMember(db, serverId, userId)) return { error: 'not_member' };
  if (server.owner_id === userId) return { error: 'owner_cannot_leave' };
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(
      serverId,
      userId
    );
    db.prepare('DELETE FROM role_members WHERE user_id = ? AND role_id IN (SELECT id FROM roles WHERE server_id = ?)').run(
      userId,
      serverId
    );
  });
  tx();
  return {};
}

/**
 * Deletes a server. Only the owner may. Every dependent row is removed by
 * FK cascades in one transaction; membership and roles go with it.
 */
function deleteServer(db, { serverId, userId }) {
  const server = getServer(db, serverId);
  if (!server) return { error: 'not_found' };
  if (server.owner_id !== userId) return { error: 'forbidden' };
  db.transaction(() => {
    db.prepare('DELETE FROM servers WHERE id = ?').run(serverId);
  })();
  return {};
}

/** Transfers ownership atomically. Old owner becomes a regular member. */
function transferOwnership(db, { serverId, ownerId, newOwnerId }) {
  const server = getServer(db, serverId);
  if (!server) return { error: 'not_found' };
  if (server.owner_id !== ownerId) return { error: 'forbidden' };
  if (ownerId === newOwnerId) return { error: 'invalid_target' };
  if (!isMember(db, serverId, newOwnerId)) return { error: 'target_not_member' };
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare('UPDATE servers SET owner_id = ? WHERE id = ?').run(newOwnerId, serverId);
    db.prepare(
      `INSERT INTO audit_logs (id, server_id, actor_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, 'ownership_transfer', 'user', ?, '{}', ?)`
    ).run(newId(), serverId, ownerId, newOwnerId, now);
  });
  tx();
  return {};
}

/** Updates name/description/icon. Requires MANAGE_SERVER. */
function updateServer(db, { serverId, userId, patch }) {
  const server = getServer(db, serverId);
  if (!server) return { error: 'not_found' };
  const { resolveServerPermissions } = require('./resolve');
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.MANAGE_SERVER)) return { error: 'forbidden' };
  const updates = [];
  const params = [];
  if ('name' in patch) {
    const name = String(patch.name || '').trim().slice(0, 100);
    if (name.length < 2) return { error: 'invalid_name' };
    updates.push('name = ?');
    params.push(name);
  }
  if ('description' in patch) {
    const description = String(patch.description || '').slice(0, 500);
    updates.push('description = ?');
    params.push(description);
  }
  if ('icon_path' in patch) {
    const icon = patch.icon_path;
    if (
      icon !== null &&
      (typeof icon !== 'string' || icon.length === 0 || icon.length > 200 || icon.includes('..') ||
        !/^[A-Za-z0-9_\-./]+$/.test(icon))
    ) {
      return { error: 'invalid_icon' };
    }
    updates.push('icon_path = ?');
    params.push(icon);
  }
  if (updates.length === 0) return { error: 'nothing_to_update' };
  params.push(serverId);
  db.prepare(`UPDATE servers SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  return { server: publicServer(getServer(db, serverId)) };
}

module.exports = {
  createServer,
  getServer,
  getMembership,
  isMember,
  isBanned,
  activeTimeout,
  listMembers,
  createInvite,
  joinByInvite,
  leaveServer,
  deleteServer,
  transferOwnership,
  updateServer,
  publicServer,
  newInviteCode,
};