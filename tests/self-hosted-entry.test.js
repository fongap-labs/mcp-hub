import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSelfHosted } from '../runtime/self-hosted/entry.ts';

test('the self-hosted entry serves the shared core over Node HTTP', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'self-hosted-'));
  const server = await startSelfHosted({ databasePath: join(dir, 'hub.db') });
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const health = await fetch(server.url + '/health');
    assert.equal(health.status, 200, await health.clone().text());
    const body = await health.json();
    assert.equal(body.ready, true);
    const mcp = await fetch(server.url + '/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(mcp.status, 401, 'MCP endpoints still require OAuth');
    assert.ok(mcp.headers.get('WWW-Authenticate'));
    const metadata = await fetch(server.url + '/.well-known/oauth-protected-resource');
    assert.equal(metadata.status, 200);
    assert.equal((await metadata.json()).resource, server.url);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the self-hosted entry is loopback-only', async () => {
  await assert.rejects(startSelfHosted({ databasePath: ':memory:', host: '0.0.0.0' }), /loopback_only/);
});
