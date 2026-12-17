import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSelfHosted } from '../runtime/self-hosted/entry.ts';

test('an isolated deployment serves locally without outbound network', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'isolated-deploy-'));
  const originalFetch = globalThis.fetch;
  const outbound = [];
  const server = await startSelfHosted({ databasePath: join(dir, 'hub.db') });
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/, 'The deployment binds loopback only');
    // Any outbound request during local serving is a failure of isolation.
    globalThis.fetch = async url => { outbound.push(String(url)); throw new Error('outbound_blocked_in_test'); };
    const health = await originalFetch(server.url + '/health');
    assert.equal(health.status, 200);
    const metadata = await originalFetch(server.url + '/.well-known/oauth-protected-resource');
    assert.equal(metadata.status, 200);
    const challenge = await originalFetch(server.url + '/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(challenge.status, 401, 'MCP still requires OAuth');
    assert.deepEqual(outbound, [], 'Serving local requests performs no outbound fetch');
    assert.ok(existsSync(join(dir, 'hub.db')), 'State stays on the local SQLite file');
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
