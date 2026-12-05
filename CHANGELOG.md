# Changelog

## 2.0.0-alpha.2 — 2026-12-05 — Phase B (communities)

### Added

- Permission engine (`src/permissions/`): 22 permission bits with explicit resolution
  rules — owner bypass, role union (OR), channel overwrites with user-overwrites-wins
  semantics, ban/timeout handling, per-bit escalation guard (you can never grant
  permissions you do not personally hold), role hierarchy (strictly-below management).
- Server lifecycle (`src/servers/`): create (with default Member role, general text and
  voice channels), edit name/description/icon, delete with cascade, ownership transfer
  with audit logging, member leave (owner must transfer or delete first), member list.
- Invites: permanent and temporary, max-use and expiry limits, preview endpoint, join
  endpoint enforcing bans and membership.
- Channels (`src/channels/`): text/voice/announcement types, categories (with
  fallback-to-uncategorized on delete), create/edit/delete/reorder/move, per-channel
  visibility computed from resolved permissions, role and user permission overwrites
  with hierarchy enforcement.
- Roles (`src/roles/`): create/edit/delete/assign/remove with hierarchy checks, default
  Member role protection, member role listing for badges.
- HTTP API (`src/api/community.js`): 25 community routes integrated into the main
  server, with a central error-code → HTTP-status map.
- Tests: permission engine suite (owner bypass, ban, timeout, role union, overwrite
  resolution order, hierarchy, escalation guard) and a full HTTP community lifecycle
  suite (create → invite → join → roles → private channels → transfer → leave → delete).

### Fixed

- Removed a dead parse branch in the channel overwrite setter before it ever shipped.
- Role escalation check now compares bits per-bit instead of as a whole set, so a
  legitimate owner role creation is not rejected.
- Owner position handling in role creation (owner holds no role rows; position cap
  previously collapsed to -1).

## 2.0.0-alpha.1 — 2026-12-05 — Phase A (foundation)

### Added

- SQLite database layer: WAL mode, enforced foreign keys, busy timeout, and an
  append-only migration system. Full 28-table Orbit data model (users, sessions,
  login attempts, servers, members, roles, role members, categories, channels,
  channel permission overwrites, invites, messages, attachments, reactions,
  DM channels/participants/messages/attachments/reactions, read states, voice
  states, notifications, friendships, bans, timeouts, moderation logs, audit
  logs, user settings).
- Authentication: Argon2id password hashing (19 MiB, time cost 2), register /
  login / logout endpoints, 256-bit session tokens stored as SHA-256 hashes with
  sliding 30-day expiry, per-device session management and revocation.
- Security: per-email brute-force lockout (5 failures → 15 min), per-IP rate
  limits on register and login, timing-equalized login responses, 1 MiB body
  cap, path traversal rejection for avatar paths, soft account deletion with
  anonymization and full session revocation.
- Profile API: display name, bio, custom status, presence (online / idle /
  dnd / invisible), avatar field.
- Test suites (node:test): migration idempotency, index presence, foreign-key
  enforcement, case-insensitive username uniqueness, session persistence across
  database reopen, full auth lifecycle (register → profile → devices → password
  change → logout → deletion), brute-force lockout, malformed route handling.

### Notes

- Repository audit found no prior source code in git history (the previously
  referenced `Orbit-1.3.0-source.zip` was never committed). This is the first
  real, version-controlled baseline of Orbit.
