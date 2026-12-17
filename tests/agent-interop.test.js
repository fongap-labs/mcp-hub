import test from 'node:test';
import assert from 'node:assert/strict';
import { processMcp } from '../src/gateway/router.ts';

const module = {
  id: 'interop', description: 'interop', instructions: 'interop',
  endpoints: [{
    id: 'default', path: '/', resourcePath: '',
    metadataPath: '/.well-known/oauth-protected-resource', name: 'interop', title: 'Interop',
  }],
  listTools: () => [{
    name: 'ping_tool', description: 'returns pong',
    inputSchema: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false },
  }],
  callTool: async (name, args) => ({ tool: name, echo: args.value ?? null }),
};
const server = { ...module.endpoints[0], module };
const auth = {
  clientId: 'mcp_interop', scopes: ['mcp:read'], allowedOwners: [], allowedResources: ['default'],
  allowedTools: ['interop:ping_tool'], authVersion: 1,
};
const env = {};
const request = (method, params, headers = {}, id = 1) => new Request('https://mcp.example/', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
});

test('a legacy client completes the handshake-based flow', async () => {
  const init = await processMcp(request('initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'legacy', version: '1' },
  }), env, auth, server);
  assert.equal((await init.json()).result.protocolVersion, '2025-06-18');
  const headers = { 'MCP-Protocol-Version': '2025-06-18' };
  const list = await processMcp(request('tools/list', {}, headers), env, auth, server);
  assert.ok((await list.json()).result.tools.some(tool => tool.name === 'ping_tool'));
  const call = await processMcp(request('tools/call', { name: 'ping_tool', arguments: { value: 'hello' } }, headers), env, auth, server);
  const callBody = await call.json();
  assert.equal(callBody.result.isError, undefined);
  assert.match(callBody.result.content[0].text, /"echo":"hello"/);
  const discover = await processMcp(request('server/discover', {}, headers), env, auth, server);
  assert.equal((await discover.json()).error.code, -32601, 'Discovery is not a legacy method');
});

test('a modern client works without any handshake', async () => {
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'modern', version: '1' },
  };
  const discover = await processMcp(request('server/discover', { _meta: meta },
    { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' }), env, auth, server);
  const discoverBody = await discover.json();
  assert.equal(discoverBody.result.resultType, 'complete');
  assert.ok(discoverBody.result.supportedVersions.includes('2026-07-28'));
  const list = await processMcp(request('tools/list', { _meta: meta },
    { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' }), env, auth, server);
  assert.equal((await list.json()).result.resultType, 'complete');
  const call = await processMcp(request('tools/call', { name: 'ping_tool', arguments: { value: 'hi' }, _meta: meta },
    { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'ping_tool' }), env, auth, server);
  const callBody = await call.json();
  assert.equal(callBody.result.resultType, 'complete');
  assert.match(callBody.result.content[0].text, /"echo":"hi"/);
});

test('the backward-compatibility probe distinguishes modern from legacy errors', async () => {
  // A modern client probing an unsupported version gets a recognized modern
  // error and should retry with a supported version, not fall back.
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '1900-01-01',
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const probe = await processMcp(request('tools/list', { _meta: meta },
    { 'MCP-Protocol-Version': '1900-01-01', 'Mcp-Method': 'tools/list' }), env, auth, server);
  assert.equal(probe.status, 400);
  const probeBody = await probe.json();
  assert.equal(probeBody.error.code, -32022);
  assert.ok(probeBody.error.data.supported.includes('2026-07-28'));
  // A legacy-shaped request has no modern error body, so the client falls
  // back to initialize and is served by the handshake path.
  const fallbackProbe = await processMcp(request('tools/list', {}), env, auth, server);
  assert.equal(fallbackProbe.status, 200);
  assert.ok((await fallbackProbe.json()).result.tools.length >= 1);
});
