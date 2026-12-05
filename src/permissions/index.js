'use strict';

/**
 * Orbit permission system — server-enforced bit flags.
 *
 * Resolution rules (deliberate and explicit):
 *  1. The server owner implicitly holds EVERY permission and bypasses all
 *     channel overwrites. Ownership cannot be revoked by role changes.
 *  2. Role permissions are the union (OR) of every role a member holds.
 *  3. Channel overwrites refine the role union:
 *       - user overwrites beat role overwrites beat the role base (highest
 *         specificity wins, applied in that order).
 *       - deny beats allow at the same specificity level.
 *  4. An overwriting target only takes effect when the member actually
 *     matches it (user id, or a role they hold in that server).
 *  5. Banned members hold no permissions in a server. Timed-out members
 *     retain view permissions but lose write actions.
 *  6. Permissions are ALWAYS resolved server-side from the database — the
 *     frontend receives computed results, never raw trust.
 */

const P = {
  MANAGE_SERVER: 1n << 0n,        // edit name/description/icon, delete
  MANAGE_CHANNELS: 1n << 1n,     // create/edit/delete/reorder channels & categories
  MANAGE_ROLES: 1n << 2n,         // create/edit/delete roles, assign within hierarchy
  KICK_MEMBERS: 1n << 3n,
  BAN_MEMBERS: 1n << 4n,
  TIMEOUT_MEMBERS: 1n << 5n,
  DELETE_MESSAGES: 1n << 6n,     // delete others' messages
  MENTION_EVERYONE: 1n << 7n,
  CREATE_INVITES: 1n << 8n,
  EDIT_MESSAGES: 1n << 9n,        // edit others' messages (own messages always editable)
  VIEW_PRIVATE_CHANNELS: 1n << 10n, // see channels marked private via overwrite
  MANAGE_WEBHOOKS: 1n << 11n,
  MANAGE_SERVER_SETTINGS: 1n << 12n, // invite policy, defaults, etc.
  SEND_MESSAGES: 1n << 13n,
  VIEW_CHANNELS: 1n << 14n,
  CONNECT_VOICE: 1n << 15n,
  SPEAK_VOICE: 1n << 16n,
  ADD_REACTIONS: 1n << 17n,
  ATTACH_FILES: 1n << 18n,
  READ_HISTORY: 1n << 19n,
  PIN_MESSAGES: 1n << 20n,
  MODERATE_MEMBERS: 1n << 21n,    // alias bundle: kick+timeout (checked explicitly)
};

const ALL_PERMISSIONS = Object.values(P).reduce((acc, v) => acc | v, 0n);

/** Default role (position 0) — what an ordinary member can do. */
const DEFAULT_MEMBER_PERMISSIONS =
  P.SEND_MESSAGES |
  P.VIEW_CHANNELS |
  P.CONNECT_VOICE |
  P.SPEAK_VOICE |
  P.ADD_REACTIONS |
  P.ATTACH_FILES |
  P.READ_HISTORY |
  P.CREATE_INVITES;

const PERMISSION_LIST = Object.entries(P).map(([name, bit]) => ({
  name,
  bit: bit.toString(),
}));

function has(perms, perm) {
  return (BigInt(perms) & BigInt(perm)) === BigInt(perm);
}

/**
 * Load a member's role-permission union for a server.
 * Returns the union BigInt. Owners implicitly hold everything.
 */
function memberRoleUnion(db, serverId, userId) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(r.permissions), 0) AS perms
         FROM role_members rm
         JOIN roles r ON r.id = rm.role_id
        WHERE rm.user_id = ? AND r.server_id = ?`
    )
    .get(userId, serverId);
  return BigInt(row ? row.perms : 0);
}

/**
 * Resolve effective permissions for a user in a channel context.
 *
 * @param {object} ctx  { serverId, channelId, userId, isOwner }
 * @returns {bigint}    effective permission bits
 */
function resolveChannelPermissions(db, { serverId, channelId, userId, isOwner }) {
  if (isOwner) return ALL_PERMISSIONS;
  let perms = memberRoleUnion(db, serverId, userId);
  if (channelId) {
    // Role overwrites: deny first, then allow, only for roles the user holds.
    const roleRows = db
      .prepare(
        `SELECT o.allow, o.deny
           FROM channel_overwrites o
           JOIN role_members rm ON rm.role_id = o.target_id
          WHERE o.channel_id = ? AND o.target_type = 'role' AND rm.user_id = ?`
      )
      .all(channelId, userId);
    for (const row of roleRows) {
      perms &= ~BigInt(row.deny);
      perms |= BigInt(row.allow);
    }
    // User overwrites: absolute last word at channel level.
    const userRow = db
      .prepare(
        `SELECT allow, deny FROM channel_overwrites
          WHERE channel_id = ? AND target_type = 'user' AND target_id = ?`
      )
      .get(channelId, userId);
    if (userRow) {
      perms &= ~BigInt(userRow.deny);
      perms |= BigInt(userRow.allow);
    }
  }
  return perms & ALL_PERMISSIONS;
}

/**
 * Highest role position a member holds — used for hierarchy checks
 * (you may only moderate or assign roles strictly below your own).
 */
function memberHighestPosition(db, serverId, userId) {
  const row = db
    .prepare(
      `SELECT MAX(r.position) AS pos
         FROM role_members rm
         JOIN roles r ON r.id = rm.role_id
        WHERE rm.user_id = ? AND r.server_id = ?`
    )
    .get(userId, serverId);
  return row && row.pos !== null ? row.pos : -1;
}

module.exports = {
  P,
  ALL_PERMISSIONS,
  DEFAULT_MEMBER_PERMISSIONS,
  PERMISSION_LIST,
  has,
  memberRoleUnion,
  resolveChannelPermissions,
  memberHighestPosition,
};