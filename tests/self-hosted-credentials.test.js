import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSelfHosted } from '../runtime/self-hosted/entry.ts';
import { keyringCredentialStore } from '../src/adapters/cloudflare.ts';

test('the local credential store seals and unseals through SQLite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'self-credentials-'));
  const server = await startSelfHosted({ databasePath: join(dir, 'hub.db') });
  try {
    const store = keyringCredentialStore(server.env);
    const sealed = await store.seal('acme', 'token-value');
    const now = Date.now();
    await server.env.MCP_DB.prepare(
      'INSERT INTO github_connections(owner,owner_kind,key_id,iv,ciphertext,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    ).bind('acme', 'Organization', sealed.keyId, sealed.iv, sealed.ciphertext, 1, now, now).run();
    const row = await server.env.MCP_DB.prepare(
      'SELECT owner,key_id,iv,ciphertext FROM github_connections WHERE owner=? AND enabled=1',
    ).bind('acme').first();
    assert.ok(row);
    assert.ok(!JSON.stringify(row).includes('token-value'), 'Only ciphertext is stored');
    const envelope = { keyId: String(row.key_id), iv: String(row.iv), ciphertext: String(row.ciphertext) };
    assert.equal(await store.unseal('acme', envelope), 'token-value');
    await assert.rejects(store.unseal('other', envelope), 'Owner is the AAD: another owner cannot decrypt');
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
