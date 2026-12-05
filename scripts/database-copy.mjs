import { DatabaseSync } from 'node:sqlite';
import { link, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// A snapshot includes committed WAL data. Publish only after validation.
export async function copyDatabase(source, destination) {
  const output = resolve(destination);
  const temporary = await mkdtemp(join(dirname(output), '.orbit-copy-'));
  const snapshot = join(temporary, 'snapshot.sqlite');
  try {
    const database = new DatabaseSync(resolve(source), { readOnly: true });
    try {
      database.exec('PRAGMA busy_timeout=5000');
      if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='schema_migrations' AND type='table'").get()) {
        throw new Error('La source doit être une base Orbit migrée.');
      }
      database.prepare('VACUUM INTO ?').run(snapshot);
    } finally {
      database.close();
    }
    const verification = new DatabaseSync(snapshot, { readOnly: true });
    try {
      if (verification.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
          verification.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('La copie SQLite a échoué au contrôle d’intégrité.');
      }
    } finally {
      verification.close();
    }
    // Both paths share a filesystem. An existing destination is never replaced.
    await link(snapshot, output);
  } finally {
    await rm(temporary, { force: true, recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [source, destination] = process.argv.slice(2);
  if (!source || !destination) {
    console.error('Usage: node scripts/database-copy.mjs <source.sqlite> <nouvelle-copie.sqlite>');
    process.exitCode = 2;
  } else {
    await copyDatabase(source, destination);
    console.log('Copie SQLite vérifiée.');
  }
}
