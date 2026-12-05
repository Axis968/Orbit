'use strict';

const { P, memberRoleUnion, ALL_PERMISSIONS } = require('../permissions');

/**
 * Server-scope permission resolution (no channel overwrites).
 * Owner => everything. Otherwise the union of held roles.
 * Banned members hold nothing; active timeout strips write actions.
 */
function resolveServerPermissions(db, serverId, userId) {
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return 0n;
  if (server.owner_id === userId) return ALL_PERMISSIONS;
  const member = db
    .prepare('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?')
    .get(serverId, userId);
  if (!member) return 0n;
  const banned = db
    .prepare('SELECT 1 FROM bans WHERE server_id = ? AND user_id = ?')
    .get(serverId, userId);
  if (banned) return 0n;
  let perms = memberRoleUnion(db, serverId, userId);
  const timedOut = db
    .prepare('SELECT 1 FROM timeouts WHERE server_id = ? AND user_id = ? AND until > ?')
    .get(serverId, userId, Date.now());
  if (timedOut) {
    // Keep read-only permissions during a timeout.
    perms &= P.VIEW_CHANNELS | P.READ_HISTORY | P.CONNECT_VOICE;
  }
  return perms;
}

module.exports = { resolveServerPermissions };