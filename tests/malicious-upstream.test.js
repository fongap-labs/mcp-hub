import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicError, apiFetch, apiFetchText, githubPath } from '../src/github.ts';

async function withFetch(stub, run) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await run(); } finally { globalThis.fetch = original; }
}

test('malformed and oversized upstream responses fail closed', async () => {
  await withFetch(async () => new Response('not json', { status: 200 }), async () => {
    await assert.rejects(apiFetch('token', '/repos/acme/demo'), /Invalid response from GitHub/);
  });
  await withFetch(async () => new Response('x'.repeat(200000), { status: 200 }), async () => {
    await assert.rejects(apiFetch('token', '/repos/acme/demo'), /GitHub response too large/);
  });
  await withFetch(async () => new Response('{}', { status: 500 }), async () => {
    await assert.rejects(apiFetch('token', '/repos/acme/demo'), /GitHub request failed \(HTTP 500\)/);
  });
});

test('upstream redirects and hostile locations are rejected', async () => {
  for (const location of ['http://169.254.169.254/latest/meta-data', 'https://evil.example/logs', 'http://127.0.0.1/']) {
    await withFetch(async () => new Response(null, { status: 302, headers: { Location: location } }),
      async () => { await assert.rejects(apiFetchText('token', '/x'), /Unexpected log host/); });
  }
  await withFetch(async () => new Response('log text', { status: 200 }),
    async () => { assert.equal(await apiFetchText('token', '/x'), 'log text'); });
});

test('paths reject injection characters before any request', () => {
  for (const owner of ['acme\r\nX-Injected: 1', 'acme/../x', 'acme?x=1']) {
    assert.throws(() => githubPath({ owner, repo: 'demo', kind: 'repo' }), PublicError, JSON.stringify(owner));
  }
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'file', path: 'a/\u0000b' }), PublicError);
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'commit', ref: 'main\r\nX: 1' }), PublicError);
});
