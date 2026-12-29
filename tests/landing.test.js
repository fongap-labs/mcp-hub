import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.ts';

const origin = 'https://mcp.example';
// No database or secrets: the landing page must not need either.
const env = { MCP_PUBLIC_URL: origin };
const get = (path, headers = {}) => worker.fetch(new Request(origin + path, { headers }), env);

test('guests get a static landing page without deployment data', async () => {
  const response = await get('/', { Accept: 'text/html,application/xhtml+xml' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  const body = await response.text();
  assert.match(body, /MCP Hub/);
  assert.match(body, /\/brand\/landing\.css/);
  assert.match(body, /\/admin/);
  for (const leak of ['mcp_', 'github:', 'owner', 'token', 'Bearer']) {
    assert.ok(!body.includes(leak), 'the landing page must not mention ' + leak);
  }
});

test('the landing stylesheet is served without touching storage', async () => {
  const response = await get('/brand/landing.css');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/css/);
  assert.match(await response.text(), /--brand:#286F78/);
});

test('MCP clients keep their protocol path', async () => {
  assert.notEqual((await get('/', { Accept: 'application/json' })).status, 200);
  assert.notEqual((await get('/', { Accept: 'text/html', Authorization: 'Bearer invalid' })).status, 200);
  const post = await worker.fetch(new Request(origin + '/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }), env);
  assert.notEqual(post.status, 200);
  const head = await worker.fetch(new Request(origin + '/', { method: 'HEAD', headers: { Accept: 'text/html' } }), env);
  assert.notEqual(head.status, 200);
});

test('official rounded brand master is shared by landing page and favicon', async () => {
  const { readFile } = await import('node:fs/promises');
  const master = (await readFile(new URL('../resources/brand/mcp-hub-logo-master-rounded.svg', import.meta.url), 'utf8')).trim();
  const masterBody = master.split('\n').slice(1, -1).join('\n');
  const expected = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true">\n  <g transform="scale(0.64)">\n' + masterBody + '\n  </g>\n</svg>';
  const favicon = await get('/brand/icon.svg');
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get('content-type'), /image\/svg\+xml/);
  assert.equal(await favicon.text(), expected);
  const landing = await get('/', { Accept: 'text/html' });
  const body = await landing.text();
  assert.ok(body.includes(expected));
  assert.match(body, /href="\/brand\/icon\.svg"/);
});
