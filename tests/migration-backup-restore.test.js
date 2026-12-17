import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const migrations = fileURLToPath(new URL('../migrations', import.meta.url));

// Windows may keep SQLite files locked briefly after close; temp data is disposable.
function cleanup(dir) {
  try { cleanup(dir); } catch { /* best effort */ }
}

function migrate(db) {
  const files = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
  for (const file of files) db.exec(readFileSync(join(migrations, file), 'utf8'));
  return files;
}

function schema(db) {
  return db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .all().map(row => row.type + ':' + row.name);
}

test('every migration applies in filename order and builds the schema', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const files = migrate(db);
    assert.ok(files.length >= 6, 'all committed migrations are applied');
    assert.deepEqual(files, [...files].sort(), 'Filename order is the only order');
    const objects = schema(db);
    assert.ok(objects.includes('table:oauth_clients'));
    assert.ok(objects.includes('table:github_connections'));
    assert.ok(objects.some(entry => entry.startsWith('table:runner_')));
    assert.ok(objects.some(entry => entry.startsWith('table:approval_')));
  } finally { db.close(); }
});

test('a SQLite backup preserves schema and data and can be restored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-backup-'));
  const source = join(dir, 'source.db');
  const backup = join(dir, 'backup.db');
  const restored = join(dir, 'restored.db');
  try {
    const db = new DatabaseSync(source);
    migrate(db);
    db.exec('CREATE TABLE backup_probe(value TEXT NOT NULL)');
    db.prepare('INSERT INTO backup_probe(value) VALUES(?)').run('kept');
    const expectedSchema = schema(db);
    db.exec("VACUUM INTO '" + backup.replace(/'/g, "''") + "'");
    db.close();

    const backupDb = new DatabaseSync(backup, { readOnly: true });
    assert.deepEqual(schema(backupDb), expectedSchema, 'The backup schema matches');
    assert.equal(backupDb.prepare('SELECT value FROM backup_probe').get().value, 'kept', 'The backup data matches');
    backupDb.close();

    copyFileSync(backup, restored);
    const restoredDb = new DatabaseSync(restored);
    assert.deepEqual(schema(restoredDb), expectedSchema);
    assert.equal(restoredDb.prepare('SELECT value FROM backup_probe').get().value, 'kept');
    restoredDb.close();
  } finally { cleanup(dir); }
});

test('a corrupt or foreign file is rejected instead of silently opened', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-backup-'));
  try {
    const corrupt = join(dir, 'corrupt.db');
    writeFileSync(corrupt, 'this is not a sqlite database');
    // SQLite opens lazily; the file is rejected on the first read.
    assert.throws(() => {
      const db = new DatabaseSync(corrupt);
      try { db.prepare('SELECT name FROM sqlite_master').all(); } finally { db.close(); }
    }, /not a database|file is not a database/i);
  } finally { cleanup(dir); }
});
