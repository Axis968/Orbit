import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyDatabase } from '../scripts/database-copy.mjs';

test('backs up committed WAL data and restores into a fresh path', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-copy-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const live = join(dir, 'live.sqlite'), backup = join(dir, 'backup.sqlite'), restored = join(dir, 'restored.sqlite');
  const db = new DatabaseSync(live);
  try {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE schema_migrations(version INTEGER); INSERT INTO schema_migrations VALUES(4)');
    await copyDatabase(live, backup);
    db.exec('INSERT INTO schema_migrations VALUES(5)');
    await assert.rejects(copyDatabase(live, backup), { code: 'EEXIST' });
  } finally {
    db.close();
  }
  await copyDatabase(backup, restored);
  const copy = new DatabaseSync(restored);
  try {
    assert.deepEqual(copy.prepare('SELECT version FROM schema_migrations').all().map(row => row.version), [4]);
  } finally {
    copy.close();
  }
});
