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
| Servers, channels, roles, permissions | 🔜 Phase B |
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
  db/        SQLite bootstrap, migration runner, schema
  auth/      Argon2id passwords, sessions, brute-force protection
  api/       HTTP API (auth, users, sessions)
test/        node:test suites (database + auth lifecycle)
```

### HTTP API (Phase A)

| Method | Route | Description |
|---|---|---|
| POST | `/api/auth/register` | Create account; returns session token |
| POST | `/api/auth/login` | Login (locks after 5 failures per email for 15 min) |
| POST | `/api/auth/logout` | Revoke current session |
| GET | `/api/users/@me` | Current user profile |
| PATCH | `/api/users/@me` | Update display name, bio, custom status, presence, avatar |
| POST | `/api/users/@me/password` | Change password; revokes all other sessions |
| GET | `/api/users/@me/sessions` | List active sessions/devices |
| DELETE | `/api/users/@me/sessions/:id` | Revoke another device's session |
| DELETE | `/api/users/@me` | Delete account (requires password; soft delete) |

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
  avatar paths reject `..` traversal.
- **SQLite:** WAL mode, enforced foreign keys, every statement parameterized —
  no string-concatenated SQL anywhere.

## Database

28 tables: `users`, `sessions`, `login_attempts`, `servers`, `server_members`, `roles`,
`role_members`, `channel_categories`, `channels`, `channel_overwrites`, `invites`,
`messages`, `attachments`, `reactions`, `dm_channels`, `dm_participants`, `dm_messages`,
`dm_attachments`, `dm_reactions`, `read_states`, `voice_states`, `notifications`,
`friendships`, `bans`, `timeouts`, `moderation_logs`, `audit_logs`, `user_settings`.

Migrations are append-only and tracked in `schema_migrations`; each runs in one
transaction with its bookkeeping row, and applied migrations are never re-run.

## Roadmap

- **Phase B** — servers, memberships, invites, channels, roles + server-enforced permissions
- **Phase C** — WebSocket gateway, messaging (edit/delete/reply/reactions/pins), DMs,
  attachments, read states, search
- **Phase D** — WebRTC voice, video, screen share; TURN/coturn deployment guide
- **Phase E** — Electron shell (context isolation, secure IPC) + ORBIT dark design system
- **Phase F** — performance pass, security review, packaging, tagged release
