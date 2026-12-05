'use strict';

const crypto = require('node:crypto');
const { P } = require('../permissions');
const { resolveChannelPermissions } = require('../permissions');
const { resolveServerPermissions } = require('../servers/resolve');

/**
 * Channel service: create / edit / delete / reorder channels and categories,
 * plus permission overwrites. Authorization is enforced here, server-side.
 */

const CHANNEL_TYPES = ['text', 'voice', 'announcement'];
const NAME_RE = /^[a-z0-9\- ]{1,64}$/;

function newId() {
  return crypto.randomUUID();

}

function publicChannel(row) {
  return {
    id: row.id,
    server_id: row.server_id,
    category_id: row.category_id,
    type: row.type,
    name: row.name,
    topic: row.topic,
    position: row.position,
    is_private: Boolean(row.is_private),
    created_at: row.created_at,
  };
}

function getChannel(db, channelId) {
  return db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
}

function requireServerPerm(db, serverId, userId, perm) {
  const perms = resolveServerPermissions(db, serverId, userId);
  if (!(perms & BigInt(perm))) return { error: 'forbidden' };
  return { perms };
}

function createCategory(db, { serverId, userId, name, position }) {
  const check = requireServerPerm(db, serverId, userId, P.MANAGE_CHANNELS);
  if (check.error) return check;
  const trimmed = String(name || '').trim().slice(0, 64);
  if (!trimmed) return { error: 'invalid_name' };
  const id = newId();
  db.prepare(
    `INSERT INTO channel_categories (id, server_id, name, position) VALUES (?, ?, ?, ?)`
  ).run(id, serverId, trimmed, Number.isInteger(position) ? position : 0);
  return { category: { id, server_id: serverId, name: trimmed, position: position || 0 } };
}

function deleteCategory(db, { serverId, categoryId, userId }) {
  const check = requireServerPerm(db, serverId, userId, P.MANAGE_CHANNELS);
  if (check.error) return check;
  const row = db
    .prepare('SELECT * FROM channel_categories WHERE id = ? AND server_id = ?')
    .get(categoryId, serverId);
  if (!row) return { error: 'not_found' };
  db.prepare('DELETE FROM channel_categories WHERE id = ?').run(categoryId);
  return {};
}

function createChannel(db, { serverId, userId, type, name, topic, categoryId, isPrivate, position }) {
  const check = requireServerPerm(db, serverId, userId, P.MANAGE_CHANNELS);
  if (check.error) return check;
  if (!CHANNEL_TYPES.includes(type)) return { error: 'invalid_type' };
  const trimmed = String(name || '').trim().toLowerCase().slice(0, 64);
  if (!NAME_RE.test(trimmed)) {
    return { error: 'invalid_name', message: 'Channel names: 1-64 chars, a-z 0-9, spaces and hyphens.' };
  }
  if (categoryId) {
    const cat = db
      .prepare('SELECT id FROM channel_categories WHERE id = ? AND server_id = ?')
      .get(categoryId, serverId);
    if (!cat) return { error: 'invalid_category' };
  }
  const id = newId();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO channels (id, server_id, category_id, type, name, topic, position, is_private, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      serverId,
      categoryId || null,
      type,
      trimmed,
      String(topic || '').slice(0, 1024),
      Number.isInteger(position) ? position : 0,
      isPrivate ? 1 : 0,
      now
    );
    db.prepare(
      `INSERT INTO audit_logs (id, server_id, actor_id, action, target_type, target_id, details, created_at)
       VALUES (?, ?, ?, 'channel_create', 'channel', ?, '{}', ?)`
    ).run(newId(), serverId, userId, id, now);
  });
  tx();
  return { channel: publicChannel(getChannel(db, id)) };
}

function updateChannel(db, { serverId, channelId, userId, patch }) {
  const channel = getChannel(db, channelId);
  if (!channel || channel.server_id !== serverId) return { error: 'not_found' };
  const check = requireServerPerm(db, serverId, userId, P.MANAGE_CHANNELS);
  if (check.error) return check;
  const updates = [];
  const params = [];
  if ('name' in patch) {
    const name = String(patch.name || '').trim().toLowerCase().slice(0, 64);
    if (!NAME_RE.test(name)) return { error: 'invalid_name' };
    updates.push('name = ?');
    params.push(name);
  }
  if ('topic' in patch) {
    updates.push('topic = ?');
    params.push(String(patch.topic || '').slice(0, 1024));
  }
  if ('category_id' in patch) {
    const catId = patch.category_id;
    if (catId === null) {
      updates.push('category_id = NULL');
    } else {
      const cat = db
        .prepare('SELECT id FROM channel_categories WHERE id = ? AND server_id = ?')
        .get(catId, serverId);
      if (!cat) return { error: 'invalid_category' };
      updates.push('category_id = ?');
      params.push(catId);
    }
  }
  if ('is_private' in patch) {
    updates.push('is_private = ?');
    params.push(patch.is_private ? 1 : 0);
  }
  if ('position' in patch) {
    if (!Number.isInteger(patch.position) || patch.position < 0 || patch.position > 1000) {
      return { error: 'invalid_position' };
    }
    updates.push('position = ?');
    params.push(patch.position);
  }
  if (updates.length === 0) return { error: 'nothing_to_update' };
  params.push(channelId);
  db.prepare(`UPDATE channels SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  return { channel: publicChannel(getChannel(db, channelId)) };
}

function deleteChannel(db, { serverId, channelId, userId }) {
  const channel = getChannel(db, channelId);
  if (!channel || channel.server_id !== serverId) return { error: 'not_found' };
  const check = requireServerPerm(db, serverId, userId, P.MANAGE_CHANNELS);
  if (check.error) return check;
  db.prepare('DELETE FROM channels WHERE id = ?').run(channelId);
  return {};
}

/** Lists channels and categories the user is allowed to view. */
function listChannelsForUser(db, serverId, userId) {
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return { error: 'not_found' };
  const member = db
    .prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?')
    .get(serverId, userId);
  if (!member) return { error: 'not_member' };
  const categories = db
    .prepare('SELECT * FROM channel_categories WHERE server_id = ? ORDER BY position, name')
    .all(serverId);
  const allChannels = db
    .prepare('SELECT * FROM channels WHERE server_id = ? ORDER BY position, created_at')
    .all(serverId);
  const visible = [];
  for (const channel of allChannels) {
    const perms = resolveChannelPermissions(db, {
      serverId,
      channelId: channel.id,
      userId,
      isOwner: server.owner_id === userId,
    });
    if ((perms & P.VIEW_CHANNELS) || (perms & P.VIEW_PRIVATE_CHANNELS)) {
      visible.push(publicChannel(channel));
    }
  }
  return { categories, channels: visible };
}

/**
 * Sets a permission overwrite for a role or user on a channel.
 * Requires MANAGE_ROLES (consistent with Discord-style semantics: role
 * management permission governs permission grants).
 */
function setOverwrite(db, { serverId, channelId, userId, targetType, targetId, allow, deny }) {
  const channel = getChannel(db, channelId);
  if (!channel || channel.server_id !== serverId) return { error: 'not_found' };
  const check = requireServerPerm(db, serverId, userId, P.MANAGE_ROLES);
  if (check.error) return check;
  if (!['role', 'user'].includes(targetType)) return { error: 'invalid_target_type' };
  if (targetType === 'role') {
    const role = db
      .prepare('SELECT id, position FROM roles WHERE id = ? AND server_id = ?')
      .get(targetId, serverId);
    if (!role) return { error: 'invalid_target' };
    const { memberHighestPosition } = require('../permissions');
    const actorPos = memberHighestPosition(db, serverId, userId);
    const server = db.prepare('SELECT owner_id FROM servers WHERE id = ?').get(serverId);
    if (server.owner_id !== userId && role.position >= actorPos) {
      return { error: 'hierarchy' };
    }
  } else {
    const target = db
      .prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?')
      .get(serverId, targetId);
    if (!target) return { error: 'invalid_target' };
  }
  let allowBits = 0n;
  let denyBits = 0n;
  try {
    allowBits = allow === undefined || allow === null ? 0n : BigInt(allow) & BigInt(0x7fffffffffffffff) | BigInt(allow) >= 0n ? BigInt(allow) : 0n;
  } catch {
    return { error: 'invalid_bits' };
  }
  // Simpler and safer: parse, then mask to the known permission set.
  const { ALL_PERMISSIONS } = require('../permissions');
  try {
    allowBits = allow === undefined || allow === null ? 0n : BigInt(allow) & ALL_PERMISSIONS;
    denyBits = deny === undefined || deny === null ? 0n : BigInt(deny) & ALL_PERMISSIONS;
  } catch {
    return { error: 'invalid_bits' };
  }
  if (allowBits === 0n && denyBits === 0n) {
    db.prepare(
      'DELETE FROM channel_overwrites WHERE channel_id = ? AND target_type = ? AND target_id = ?'
    ).run(channelId, targetType, targetId);
    return {};
  }
  db.prepare(
    `INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (channel_id, target_type, target_id) DO UPDATE SET allow = excluded.allow, deny = excluded.deny`
  ).run(channelId, targetType, targetId, allowBits.toString(), denyBits.toString());
  return {};
}

module.exports = {
  CHANNEL_TYPES,
  createChannel,
  updateChannel,
  deleteChannel,
  createCategory,
  deleteCategory,
  listChannelsForUser,
  setOverwrite,
  getChannel,
  publicChannel,
};