import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createEncryptedBackup, restoreEncryptedBackup } from '../runtime/backup/encrypted-backup.ts';

const key = randomBytes(32);

test('backups round-trip and reject wrong keys or tampering', () => {
  const data = Buffer.from('{"private":"knowledge"}');
  const archive = createEncryptedBackup(data, key, { createdAt: 1000 });
  assert.equal(archive.manifest.createdAt, 1000);
  assert.equal(archive.manifest.plaintextBytes, data.length);
  assert.ok(!archive.ciphertext.includes('private'), 'The archive does not contain plaintext');
  assert.ok(!JSON.stringify(archive.manifest).includes(key.toString('base64')), 'The key is never stored');
  assert.deepEqual(restoreEncryptedBackup(archive, key), data);
  assert.throws(() => restoreEncryptedBackup(archive, randomBytes(32)));
  const raw = Buffer.from(archive.ciphertext, 'base64');
  raw[0] ^= 0xff;
  assert.throws(() => restoreEncryptedBackup({ ...archive, ciphertext: raw.toString('base64') }, key));
  assert.throws(() => restoreEncryptedBackup({ ...archive, manifest: { ...archive.manifest, sha256: '0'.repeat(64) } }, key));
  assert.throws(() => restoreEncryptedBackup(archive, Buffer.alloc(16)), /backup_key_must_be_32_bytes/);
});

test('a full drill: backup a migrated SQLite database, encrypt, restore and verify', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-drill-'));
  const migrations = fileURLToPath(new URL('../migrations', import.meta.url));
  try {
    const source = join(dir, 'source.db');
    const db = new DatabaseSync(source);
    for (const file of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      db.exec(readFileSync(join(migrations, file), 'utf8'));
    }
    db.exec('CREATE TABLE drill_probe(value TEXT NOT NULL)');
    db.prepare('INSERT INTO drill_probe(value) VALUES(?)').run('kept');
    const snapshot = join(dir, 'snapshot.db');
    db.exec("VACUUM INTO '" + snapshot.replace(/'/g, "''") + "'");
    db.close();

    const archive = createEncryptedBackup(readFileSync(snapshot), key);
    const restored = join(dir, 'restored.db');
    writeFileSync(restored, restoreEncryptedBackup(archive, key));
    const restoredDb = new DatabaseSync(restored, { readOnly: true });
    try {
      assert.equal(restoredDb.prepare('SELECT value FROM drill_probe').get().value, 'kept');
      assert.ok(restoredDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='oauth_clients'").get(),
        'The migrated schema survives the drill');
    } finally { restoredDb.close(); }
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort */ }
  }
});
