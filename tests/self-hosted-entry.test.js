import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSelfHosted } from '../runtime/self-hosted/entry.ts';
import { createLocalQueue } from '../runtime/self-hosted/queue.ts';
import { localIdentityEnabled } from '../src/access.ts';
import { totpAt } from '../src/totp.ts';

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

test('the local queue drains batches and honors retry', async () => {
  const queue = createLocalQueue();
  await queue.send({ type: 'a' });
  await queue.sendBatch([{ body: { type: 'b' } }, { body: { type: 'c' } }]);
  assert.equal(queue.size(), 3);
  const seen = [];
  const drained = await queue.drain(async batch => {
    assert.equal(batch.queue, 'local');
    for (const message of batch.messages) {
      seen.push(message.body);
      if (message.body.type === 'b') message.retry(); else message.ack();
    }
  });
  assert.equal(drained, 3);
  assert.deepEqual(seen, [{ type: 'a' }, { type: 'b' }, { type: 'c' }]);
  assert.equal(queue.size(), 1, 'Retried messages stay queued');
});

test('the self-hosted entry is loopback-only', async () => {
  await assert.rejects(startSelfHosted({ databasePath: ':memory:', host: '0.0.0.0' }), /loopback_only/);
});

test('local identity is loopback-only and admin requires the TOTP session', async () => {
  const enabled = { MCP_LOCAL_IDENTITY: 'enabled' };
  assert.equal(localIdentityEnabled({ ...enabled, MCP_PUBLIC_URL: 'http://127.0.0.1:8787' }), true);
  assert.equal(localIdentityEnabled({ ...enabled, MCP_PUBLIC_URL: 'https://mcp.example' }), false, 'Never for a public origin');
  assert.equal(localIdentityEnabled({ MCP_PUBLIC_URL: 'http://127.0.0.1:8787' }), false, 'Never without the explicit flag');

  const dir = mkdtempSync(join(tmpdir(), 'self-hosted-admin-'));
  const server = await startSelfHosted({ databasePath: join(dir, 'hub.db') });
  try {
    const admin = await fetch(server.url + '/admin');
    assert.equal(admin.status, 200, 'The local TOTP login page is reachable without Cloudflare Access');
    assert.ok((await admin.text()).includes('totp_code'), 'The login form is served');
    const login = await fetch(server.url + '/admin/login', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: server.url },
      body: new URLSearchParams({ totp_code: await totpAt(server.env.MCP_TOTP_SECRET, Math.floor(Date.now() / 30000) - 1) }),
    });
    assert.equal(login.status, 303, 'A valid TOTP code starts a session');
    assert.match(login.headers.get('set-cookie') ?? '', /HttpOnly/);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
