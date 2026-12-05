# Orbit

Orbit is a self-hosted community chat platform: a Node.js + SQLite backend, a WebSocket
real-time layer, and an Electron desktop client — built as a serious, self-hostable
alternative to Discord.

> **Status:** Rebuild in progress. A repository audit on 2026-12-05 found that this
> repository contained only a README referring to an `Orbit-1.3.0-source.zip` that was
> never committed; no source code existed anywhere in git history. Development therefore
> restarted from a clean, fully version-controlled baseline at `v2.0.0-alpha.1`.

## Current state

| Area | Status |
|---|---|
| SQLite schema + append-only migrations (28 tables) | ✅ Done, tested |
| Argon2id password hashing (OWASP parameters) | ✅ Done, tested |
| Sessions: hashed tokens, sliding expiry, device management | ✅ Done, tested |
| Brute-force lockout + per-IP rate limits | ✅ Done, tested |
| Auth + profile HTTP API | ✅ Done, tested |
| Soft account deletion with anonymization | ✅ Done, tested |
| Permission engine (bit flags, overwrites, hierarchy) | ✅ Done, tested |
| Servers, memberships, ownership transfer | ✅ Done, tested |
| Invites: permanent, temporary, usage/expiry limits | ✅ Done, tested |
| Channels: text/voice/announcement, categories, privacy | ✅ Done, tested |
| Roles: CRUD, assignment, hierarchy, escalation guard | ✅ Done, tested |
| WebSocket gateway, messaging, DMs | 🔜 Phase C |
| WebRTC voice / video / screen share | 🔜 Phase D |
| Electron client + ORBIT design system | 🔜 Phase E |
| Packaging, release | 🔜 Phase F |

## Development

Requires Node.js 20+.

```bash
npm install    # runtime deps: better-sqlite3, @node-rs/argon2
npm test       # backend test suite (node:test)
npm run api    # HTTP API on http://127.0.0.1:4400 (ORBIT_PORT to change)
```

Data lives in `data/orbit.db` (override with `ORBIT_DATA_DIR`; bind host with `ORBIT_HOST`).

## Architecture

```
src/
  db/           SQLite bootstrap, migration runner, schema
  auth/         Argon2id passwords, sessions, brute-force protection
  api/          HTTP API (auth, users, sessions, community routes)
  permissions/  Permission bit engine + overwrite resolution
  servers/      Server lifecycle, membership, invites, ownership
  channels/     Channel/category CRUD, visibility, permission overwrites
  roles/        Role CRUD, assignment, hierarchy enforcement
test/           node:test suites (db, auth, permissions, community)
```

### HTTP API

**Auth & profile**

| Method | Route | Description |
|---|---|---|
| POST | `/api/auth/register` | Create account; returns session token |
| POST | `/api/auth/login` | Login (locks after 5 failures per email for 15 min) |
| POST | `/api/auth/logout` | Revoke current session |
| GET/PATCH | `/api/users/@me` | Get/update profile, presence, avatar |
| POST | `/api/users/@me/password` | Change password; revokes other sessions |
| GET | `/api/users/@me/sessions` | List active sessions/devices |
| DELETE | `/api/users/@me/sessions/:id` | Revoke another device's session |
| DELETE | `/api/users/@me` | Delete account (requires password; soft delete) |

**Servers & communities**

| Method | Route | Description |
|---|---|---|
| GET/POST | `/api/servers` | List joined servers / create server (default roles+channels) |
| GET/PATCH/DELETE | `/api/servers/:id` | Fetch (members only) / edit (MANAGE_SERVER) / delete (owner) |
| POST | `/api/servers/:id/transfer` | Transfer ownership |
| GET | `/api/servers/:id/members` | Member list with roles |
| POST | `/api/servers/:id/leave` | Leave (owner must transfer or delete first) |
| POST | `/api/servers/:id/invites` | Create invite (max uses, expiry, temporary) |
| GET | `/api/invites/:code` | Preview an invite |
| POST | `/api/invites/:code/join` | Join via invite |

**Channels**

| Method | Route | Description |
|---|---|---|
| GET/POST | `/api/servers/:id/channels` | List visible channels / create (MANAGE_CHANNELS) |
| PATCH/DELETE | `/api/channels/:id` | Edit / delete channel |
| POST | `/api/servers/:id/categories` | Create category |
| DELETE | `/api/categories/:id` | Delete category (channels move to uncategorized) |
| PUT | `/api/channels/:id/overwrites` | Set role/user permission overwrite (MANAGE_ROLES) |

**Roles & permissions**

| Method | Route | Description |
|---|---|---|
| GET/POST | `/api/servers/:id/roles` | List / create roles |
| PATCH/DELETE | `/api/roles/:id` | Edit / delete roles (hierarchy enforced) |
| PUT/DELETE | `/api/servers/:id/members/:uid/roles/:rid` | Assign / remove a member's role |
| GET | `/api/permissions` | Permission bit reference for clients |
| GET | `/api/servers/:id/permissions/@me` | Your resolved server permissions |

## Permission model

22 permission bits (manage server/channels/roles, kick, ban, timeout, delete messages,
mention everyone, invites, private channel access, webhooks, settings, send, view,
voice connect/speak, reactions, attachments, history, pins). Resolution order:

1. **Owner** implicitly holds everything and bypasses all overwrites.
2. Role permissions are the **union (OR)** of every role held.
3. Channel overwrites refine: role overwrites apply deny-then-allow per held role;
   **user overwrites win over role overwrites**.
4. **Banned** members hold nothing; **timed-out** members keep read-only bits.
5. Hierarchy: non-owners may only manage roles strictly below their highest role, and
   **can never grant permission bits they do not personally hold** (per-bit escalation guard).

## Security model

- **Passwords:** Argon2id, 19 MiB memory, time cost 2 (OWASP-recommended parameters).
- **Session tokens:** 256-bit random, stored only as SHA-256 hashes, 30-day expiry with
  sliding renewal, individually revocable per device.
- **Brute force:** per-email lockout (5 failures → 15-minute lock) plus per-IP request
  budgets on register/login.
- **User enumeration:** login failures are timing-equalized against a dummy hash;
  deleted accounts behave exactly like unknown emails.
- **Account deletion:** soft delete — the account is anonymized and its sessions revoked;
  message history remains referentially intact. No silent data destruction.
- **Input handling:** all input validated server-side; JSON bodies capped at 1 MiB;
  avatar/icon paths reject `..` traversal.
- **SQLite:** WAL mode, enforced foreign keys, every statement parameterized —
  no string-concatenated SQL anywhere.
- **Authorization:** every community operation resolves permissions server-side from the
  database; the client only receives computed results, never trust.

## Database

28 tables: `users`, `sessions`, `login_attempts`, `servers`, `server_members`, `roles`,
`role_members`, `channel_categories`, `channels`, `channel_overwrites`, `invites`,
`messages`, `attachments`, `reactions`, `dm_channels`, `dm_participants`, `dm_messages`,
`dm_attachments`, `dm_reactions`, `read_states`, `voice_states`, `notifications`,
`friendships`, `bans`, `timeouts`, `moderation_logs`, `audit_logs`, `user_settings`.

Migrations are append-only and tracked in `schema_migrations`; each runs in one
transaction with its bookkeeping row, and applied migrations are never re-run.

## Roadmap

- **Phase C** — WebSocket gateway, messaging (edit/delete/reply/reactions/pins), DMs,
  attachments, read states, search
- **Phase D** — WebRTC voice, video, screen share; TURN/coturn deployment guide
- **Phase E** — Electron shell (context isolation, secure IPC) + ORBIT dark design system
- **Phase F** — performance pass, security review, packaging, tagged release
