'use strict';

// Append-only migration list for Orbit's SQLite schema.
//
// RULES:
// 1. Never edit an already-shipped migration. Add a new entry with a fresh id.
// 2. Never drop or rebuild tables in a way that silently destroys user data.
// 3. All statements in one migration run inside a single transaction, together
//    with the schema_migrations bookkeeping row.

const migrations = [
  {
    id: 1,
    name: 'initial-schema',
    statements: [
      `CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        display_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        avatar_path TEXT,
        bio TEXT NOT NULL DEFAULT '',
        custom_status TEXT NOT NULL DEFAULT '',
        presence TEXT NOT NULL DEFAULT 'offline'
          CHECK (presence IN ('online','idle','dnd','invisible','offline')),
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      )`,

      `CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        device_name TEXT NOT NULL DEFAULT 'unknown',
        ip_hash TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX idx_sessions_user ON sessions(user_id)`,

      `CREATE TABLE login_attempts (
        key TEXT PRIMARY KEY,
        fail_count INTEGER NOT NULL DEFAULT 0,
        window_started_at INTEGER,
        locked_until INTEGER
      )`,

      `CREATE TABLE servers (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon_path TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_servers_owner ON servers(owner_id)`,

      `CREATE TABLE server_members (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        nickname TEXT,
        joined_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, user_id)
      )`,
      `CREATE INDEX idx_server_members_user ON server_members(user_id)`,

      `CREATE TABLE roles (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#8b5cf6',
        position INTEGER NOT NULL DEFAULT 0,
        permissions INTEGER NOT NULL DEFAULT 0,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_roles_server ON roles(server_id, position)`,

      `CREATE TABLE role_members (
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        granted_at INTEGER NOT NULL,
        PRIMARY KEY (role_id, user_id)
      )`,
      `CREATE INDEX idx_role_members_user ON role_members(user_id)`,

      `CREATE TABLE channel_categories (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX idx_channel_categories_server ON channel_categories(server_id, position)`,

      `CREATE TABLE channels (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        category_id TEXT REFERENCES channel_categories(id) ON DELETE SET NULL,
        type TEXT NOT NULL CHECK (type IN ('text','voice','announcement')),
        name TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL DEFAULT 0,
        is_private INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_channels_server ON channels(server_id, position)`,

      `CREATE TABLE channel_overwrites (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        target_type TEXT NOT NULL CHECK (target_type IN ('role','user')),
        target_id TEXT NOT NULL,
        allow INTEGER NOT NULL DEFAULT 0,
        deny INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (channel_id, target_type, target_id)
      )`,

      `CREATE TABLE invites (
        code TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        inviter_id TEXT NOT NULL REFERENCES users(id),
        max_uses INTEGER,
        uses INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER,
        temporary INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_invites_server ON invites(server_id)`,

      `CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id),
        content TEXT NOT NULL DEFAULT '',
        reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        edited_at INTEGER,
        deleted_at INTEGER
      )`,
      `CREATE INDEX idx_messages_channel_time ON messages(channel_id, created_at DESC)`,
      `CREATE INDEX idx_messages_author ON messages(author_id)`,

      `CREATE TABLE attachments (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_attachments_message ON attachments(message_id)`,

      `CREATE TABLE reactions (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji)
      )`,

      `CREATE TABLE dm_channels (
        id TEXT PRIMARY KEY,
        is_group INTEGER NOT NULL DEFAULT 0,
        name TEXT,
        owner_id TEXT REFERENCES users(id),
        created_at INTEGER NOT NULL
      )`,

      `CREATE TABLE dm_participants (
        dm_id TEXT NOT NULL REFERENCES dm_channels(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at INTEGER NOT NULL,
        PRIMARY KEY (dm_id, user_id)
      )`,
      `CREATE INDEX idx_dm_participants_user ON dm_participants(user_id)`,

      `CREATE TABLE dm_messages (
        id TEXT PRIMARY KEY,
        dm_id TEXT NOT NULL REFERENCES dm_channels(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id),
        content TEXT NOT NULL DEFAULT '',
        reply_to_id TEXT REFERENCES dm_messages(id) ON DELETE SET NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        edited_at INTEGER,
        deleted_at INTEGER
      )`,
      `CREATE INDEX idx_dm_messages_time ON dm_messages(dm_id, created_at DESC)`,

      `CREATE TABLE dm_attachments (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES dm_messages(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_dm_attachments_message ON dm_attachments(message_id)`,

      `CREATE TABLE dm_reactions (
        message_id TEXT NOT NULL REFERENCES dm_messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji)
      )`,

      `CREATE TABLE read_states (
        scope_type TEXT NOT NULL CHECK (scope_type IN ('channel','dm')),
        scope_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_read_at INTEGER NOT NULL DEFAULT 0,
        mention_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scope_type, scope_id, user_id)
      )`,

      `CREATE TABLE voice_states (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        scope_type TEXT NOT NULL CHECK (scope_type IN ('channel','dm')),
        scope_id TEXT NOT NULL,
        self_mute INTEGER NOT NULL DEFAULT 0,
        self_deafen INTEGER NOT NULL DEFAULT 0,
        camera INTEGER NOT NULL DEFAULT 0,
        screen_share INTEGER NOT NULL DEFAULT 0,
        joined_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_voice_states_scope ON voice_states(scope_type, scope_id)`,

      `CREATE TABLE notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('dm','mention','reply','invite','server','voice')),
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL DEFAULT '{}',
        read INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_notifications_user ON notifications(user_id, read, created_at DESC)`,

      `CREATE TABLE friendships (
        requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('pending','accepted','blocked')),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (requester_id, addressee_id)
      )`,
      `CREATE INDEX idx_friendships_addressee ON friendships(addressee_id, status)`,

      `CREATE TABLE bans (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT NOT NULL DEFAULT '',
        banned_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, user_id)
      )`,

      `CREATE TABLE timeouts (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        until INTEGER NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        timed_out_by TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (server_id, user_id)
      )`,

      `CREATE TABLE moderation_logs (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        moderator_id TEXT NOT NULL REFERENCES users(id),
        target_user_id TEXT REFERENCES users(id),
        action TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_moderation_logs_server ON moderation_logs(server_id, created_at DESC)`,

      `CREATE TABLE audit_logs (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        actor_id TEXT NOT NULL REFERENCES users(id),
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        details TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_audit_logs_server ON audit_logs(server_id, created_at DESC)`,

      `CREATE TABLE user_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        theme TEXT NOT NULL DEFAULT 'dark',
        accent TEXT NOT NULL DEFAULT '#7c5cff',
        font_size TEXT NOT NULL DEFAULT 'medium',
        prefs TEXT NOT NULL DEFAULT '{}'
      )`
    ],
  },
];

module.exports = { migrations };