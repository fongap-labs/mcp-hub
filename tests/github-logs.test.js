import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicError, apiFetchText, githubPath } from '../src/github.ts';

async function withFetch(stub, run) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await run(); } finally { globalThis.fetch = original; }
}

test('job log paths stay on the fixed API', () => {
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'job_logs', jobId: 9 }), '/repos/acme/demo/actions/jobs/9/logs');
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'job_logs', jobId: 0 }), PublicError);
});

test('a validated log redirect is followed and read', async () => {
  const calls = [];
  const text = await withFetch(async url => {
    calls.push(String(url));
    if (String(url).startsWith('https://api.github.com/')) {
      return new Response(null, { status: 302, headers: { Location: 'https://productionresultssa1.blob.core.windows.net/logs/1.txt?sig=x' } });
    }
    return new Response('line1\nline3', { status: 200 });
  }, () => apiFetchText('token', '/repos/acme/demo/actions/jobs/9/logs'));
  assert.equal(text, 'line1\nline3');
  assert.equal(calls.length, 2);
  assert.ok(calls[1].startsWith('https://productionresultssa1.blob.core.windows.net/'));
});

test('redirects to non-GitHub or private hosts fail closed', async () => {
  for (const location of ['https://evil.example/logs', 'http://169.254.169.254/latest/meta-data', 'http://127.0.0.1/logs']) {
    await withFetch(async () => new Response(null, { status: 302, headers: { Location: location } }),
      () => assert.rejects(apiFetchText('token', '/x'), /Unexpected log host/));
  }
});

test('log reads are bounded', async () => {
  await withFetch(async () => new Response('x'.repeat(1000), { status: 200 }),
    () => assert.rejects(apiFetchText('token', '/x', { maxBytes: 100 }), /GitHub response too large/));
});
