'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { migrations } = require('./migrations');

/**
 * Opens (creating if needed) the Orbit SQLite database with safe pragmas:
 * WAL for concurrent read performance, enforced foreign keys, a busy
 * timeout for multi-process access, and NORMAL sync (safe with WAL).
 */
function openDatabase(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  return db;
}

/**
 * Applies all pending migrations in order. Each migration runs inside a
 * single transaction together with its schema_migrations bookkeeping row,
 * so a crashed migration never leaves a half-applied schema. Already
 * applied migrations are never re-run, and user data is never reset.
 * Returns the number of applied migrations on record.
 */
function migrate(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`);
  const applied = new Set(
    db.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id)
  );
  const record = db.prepare(
    'INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)'
  );
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    const run = db.transaction(() => {
      for (const statement of migration.statements) db.exec(statement);
      record.run(migration.id, migration.name, Date.now());
    });
    run();
  }
  return db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get().count;
}

module.exports = { openDatabase, migrate };