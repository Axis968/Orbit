'use strict';

const crypto = require('node:crypto');
const { P, ALL_PERMISSIONS, memberHighestPosition } = require('../permissions');
const { resolveServerPermissions } = require('../servers/resolve');

/**
 * Role service: create / edit / delete / assign, with strict hierarchy
 * enforcement. The default (Member) role cannot be deleted and is assigned
 * automatically on join. Every authorization is server-side.
 *
 * Rules:
 *  - A role may only grant permission bits its creator personally holds
 *    (checked per-bit, not as a whole set).
 *  - Non-owners may only create/edit/assign roles strictly BELOW their own
 *    highest role position. The owner bypasses the hierarchy.
 */

const COLOR_RE = /^#[0-9a-f]{6}$/;
const MAX_ROLE_NAME = 64;
const MAX_POSITION = 1000;

// Bits that are dangerous to delegate: they enable further escalation.
const DANGEROUS =
  P.MANAGE_ROLES | P.BAN_MEMBERS | P.MANAGE_SERVER | P.MANAGE_SERVER_SETTINGS;

function newId() {
  return crypto.randomUUID();
}

function publicRole(row) {
  return {
    id: row.id,
    server_id: row.server_id,
    name: row.name,
    color: row.color,
    position: row.position,
    permissions: BigInt(row.permissions).toString(),
    is_default: Boolean(row.is_default),
    created_at: row.created_at,
  };
}

function getRole(db, roleId) {
  return db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId);
}

function parsePermBits(value) {
  try {
    return BigInt(value) & ALL_PERMISSIONS;
  } catch {
    return null;
  }
}

/**
 * Per-bit escalation check: every dangerous bit in `bits` must be present
 * in the actor's own permissions. Returns true when the grant is safe.
 */
function canGrant(actorPerms, bits) {
  return ((bits & DANGEROUS) & ~BigInt(actorPerms)) === 0n;
}

function createRole(db, { serverId, userId, name, color, permissions, position }) {
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.MANAGE_ROLES)) return { error: 'forbidden' };
  const trimmed = String(name || '').trim().slice(0, MAX_ROLE_NAME);
  if (!trimmed) return { error: 'invalid_name' };
  const col = color ? String(color).toLowerCase() : '#b9bbbe';
  if (!COLOR_RE.test(col)) return { error: 'invalid_color' };
  const bits = parsePermBits(permissions);
  if (bits === null) return { error: 'invalid_permissions' };
  if (!canGrant(perms, bits)) return { error: 'cannot_grant_above_self' };

  const isOwner = server.owner_id === userId;
  let pos;
  if (isOwner) {
    pos = Number.isInteger(position) ? Math.min(Math.max(position, 0), MAX_POSITION) : 0;
  } else {
    const cap = memberHighestPosition(db, serverId, userId);
    // Non-owners: strictly below their own highest role.
    pos = Number.isInteger(position)
      ? Math.min(Math.max(position, 0), Math.max(cap - 1, 0))
      : Math.max(cap - 1, 0);
  }

  const id = newId();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO roles (id, server_id, name, color, position, permissions, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(id, serverId, trimmed, col, pos, bits.toString(), now);
    db.prepare(
      `INSERT INTO audit_logs (id, server_id, actor_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, 'role_create', 'role', ?, '{}', ?)`
    ).run(newId(), serverId, userId, id, now);
  });
  tx();
  return { role: publicRole(getRole(db, id)) };
}

function updateRole(db, { serverId, roleId, userId, patch }) {
  const role = getRole(db, roleId);
  if (!role || role.server_id !== serverId) return { error: 'not_found' };
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.MANAGE_ROLES)) return { error: 'forbidden' };
  const isOwner = server.owner_id === userId;
  const actorPos = memberHighestPosition(db, serverId, userId);
  if (!isOwner && (role.position >= actorPos || role.is_default === 1)) {
    return { error: 'hierarchy' };
  }
  const updates = [];
  const params = [];
  if ('name' in patch) {
    const name = String(patch.name || '').trim().slice(0, MAX_ROLE_NAME);
    if (!name) return { error: 'invalid_name' };
    updates.push('name = ?');
    params.push(name);
  }
  if ('color' in patch) {
    const col = patch.color === null ? '#b9bbbe' : String(patch.color).toLowerCase();
    if (!COLOR_RE.test(col)) return { error: 'invalid_color' };
    updates.push('color = ?');
    params.push(col);
  }
  if ('position' in patch) {
    if (!Number.isInteger(patch.position) || patch.position < 0 || patch.position > MAX_POSITION) {
      return { error: 'invalid_position' };
    }
    if (!isOwner && patch.position >= actorPos) return { error: 'hierarchy' };
    updates.push('position = ?');
    params.push(patch.position);
  }
  if ('permissions' in patch) {
    const bits = parsePermBits(patch.permissions);
    if (bits === null) return { error: 'invalid_permissions' };
    if (!canGrant(perms, bits)) return { error: 'cannot_grant_above_self' };
    updates.push('permissions = ?');
    params.push(bits.toString());
  }
  if (updates.length === 0) return { error: 'nothing_to_update' };
  params.push(roleId);
  db.prepare(`UPDATE roles SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  return { role: publicRole(getRole(db, roleId)) };
}

function deleteRole(db, { serverId, roleId, userId }) {
  const role = getRole(db, roleId);
  if (!role || role.server_id !== serverId) return { error: 'not_found' };
  if (role.is_default === 1) return { error: 'cannot_delete_default' };
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.MANAGE_ROLES)) return { error: 'forbidden' };
  if (
    server.owner_id !== userId &&
    (role.position >= memberHighestPosition(db, serverId, userId) || role.is_default === 1)
  ) {
    return { error: 'hierarchy' };
  }
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM roles WHERE id = ?').run(roleId);
    db.prepare(
      `INSERT INTO audit_logs (id, server_id, actor_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, 'role_delete', 'role', ?, '{}', ?)`
    ).run(newId(), serverId, userId, roleId, now);
  });
  tx();
  return {};
}

function listRoles(db, { serverId, userId }) {
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const member = db
    .prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?')
    .get(serverId, userId);
  if (!member) return { error: 'not_member' };
  const roles = db
    .prepare('SELECT * FROM roles WHERE server_id = ? ORDER BY position DESC, created_at')
    .all(serverId);
  return { roles: roles.map(publicRole) };
}

/** Assign a role to a member, respecting hierarchy on both ends. */
function assignRole(db, { serverId, roleId, targetUserId, userId }) {
  const role = getRole(db, roleId);
  if (!role || role.server_id !== serverId) return { error: 'not_found' };
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.MANAGE_ROLES)) return { error: 'forbidden' };
  const target = db
    .prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?')
    .get(serverId, targetUserId);
  if (!target) return { error: 'target_not_member' };
  const isOwner = server.owner_id === userId;
  if (!isOwner) {
    const actorPos = memberHighestPosition(db, serverId, userId);
    if (role.position >= actorPos) return { error: 'hierarchy' };
    if (targetUserId === server.owner_id) return { error: 'cannot_target_owner' };
  }
  const now = Date.now();
  db.prepare(
    'INSERT OR IGNORE INTO role_members (role_id, user_id, granted_at) VALUES (?, ?, ?)'
  ).run(roleId, targetUserId, now);
  return {};
}

function removeRole(db, { serverId, roleId, targetUserId, userId }) {
  const role = getRole(db, roleId);
  if (!role || role.server_id !== serverId) return { error: 'not_found' };
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & P.MANAGE_ROLES)) return { error: 'forbidden' };
  const isOwner = server.owner_id === userId;
  if (!isOwner) {
    if (targetUserId === server.owner_id) return { error: 'cannot_target_owner' };
    const actorPos = memberHighestPosition(db, serverId, userId);
    if (role.position >= actorPos) return { error: 'hierarchy' };
  }
  db.prepare('DELETE FROM role_members WHERE role_id = ? AND user_id = ?').run(roleId, targetUserId);
  return {};
}

/** Roles a member holds, for member list rendering. */
function memberRoles(db, serverId, userId) {
  return db
    .prepare(
      `SELECT r.id, r.name, r.color, r.position FROM roles r
         JOIN role_members rm ON rm.role_id = r.id
        WHERE r.server_id = ? AND rm.user_id = ?
        ORDER BY r.position DESC`
    )
    .all(serverId, userId);
}

module.exports = {
  createRole,
  updateRole,
  deleteRole,
  listRoles,
  assignRole,
  removeRole,
  memberRoles,
  getRole,
  publicRole,
};