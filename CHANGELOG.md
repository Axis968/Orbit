# Changelog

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
