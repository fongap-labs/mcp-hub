import test from 'node:test';
import assert from 'node:assert/strict';
import { processMcp } from '../src/gateway/router.ts';
import { PublicError } from '../src/github.ts';

const fakeToken = 'ghp_' + 'a'.repeat(30);
const endpoint = {
  id: 'default', path: '/', resourcePath: '',
  metadataPath: '/.well-known/oauth-protected-resource', name: 'secure', title: 'Secure',
};
const auth = {
  clientId: 'mcp_secure', scopes: ['mcp:read'], allowedOwners: [], allowedResources: ['default'],
  allowedTools: ['secure:public_error', 'secure:private_error'], authVersion: 1,
};
const calls = [];
const module = {
  id: 'secure', description: 'secure', instructions: 'secure', endpoints: [endpoint],
  listTools: () => [
    { name: 'public_error', description: 'throws a public error', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    { name: 'private_error', description: 'throws an internal error', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
    { name: 'hidden', description: 'not authorized for this client', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  ],
  callTool: async name => {
    calls.push(name);
    if (name === 'public_error') throw new PublicError('Upstream rejected token ' + fakeToken);
    if (name === 'private_error') throw new Error('database password ' + fakeToken);
    return { ok: true };
  },
};
const server = { ...endpoint, module };
const request = body => new Request('https://mcp.example/', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const call = name => request({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } });

test('credential material never appears in tool error paths', async () => {
  const publicBody = await (await processMcp(call('public_error'), {}, auth, server)).json();
  assert.equal(publicBody.result.isError, true);
  assert.ok(!JSON.stringify(publicBody).includes(fakeToken), 'A public error is redacted');
  const privateBody = await (await processMcp(call('private_error'), {}, auth, server)).json();
  assert.equal(privateBody.result.isError, true);
  assert.equal(privateBody.result.content[0].text, 'Operation failed', 'Internal error details are masked');
  assert.ok(!JSON.stringify(privateBody).includes(fakeToken));
});

test('unauthorized tools are neither listed nor callable', async () => {
  const listed = await (await processMcp(request({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), {}, auth, server)).json();
  const names = listed.result.tools.map(tool => tool.name);
  assert.ok(names.includes('public_error'));
  assert.ok(!names.includes('hidden'), 'The tool is filtered from the list');
  const before = calls.length;
  const denied = await processMcp(call('hidden'), {}, auth, server);
  assert.equal((await denied.json()).error.code, -32602);
  assert.equal(calls.length, before, 'The connector is never invoked for an unauthorized tool');
});

test('a token scoped to another Resource cannot reach this server', async () => {
  const foreign = { ...auth, allowedResources: ['github'] };
  const response = await processMcp(request({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), {}, foreign, server);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, -32001);
});
