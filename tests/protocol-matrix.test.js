import test from 'node:test';
import assert from 'node:assert/strict';
import { processMcp } from '../src/gateway/router.ts';

const LEGACY_VERSIONS = ['2025-03-26', '2025-06-18', '2025-11-25'];
const MODERN = '2026-07-28';

const module = {
  id: 'matrix', description: 'matrix', instructions: 'matrix',
  endpoints: [{
    id: 'default', path: '/', resourcePath: '',
    metadataPath: '/.well-known/oauth-protected-resource', name: 'matrix', title: 'Matrix',
  }],
  listTools: () => [
    { name: 'echo', description: 'echo', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false } },
    { name: 'progress', description: 'progress', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  ],
  callTool: async (name, args, _env, _auth, runtime) => {
    if (name === 'progress') {
      runtime?.reportProgress?.(1, 2, 'half');
      runtime?.reportProgress?.(2, 2);
      return { done: true };
    }
    return { tool: name, echo: args.value ?? null };
  },
  listResources: () => [{ uri: 'note://matrix', name: 'matrix note', mimeType: 'text/plain' }],
  readResource: async uri => {
    if (uri !== 'note://matrix') throw new Error('resource_not_found');
    return { contents: [{ uri, mimeType: 'text/plain', text: 'matrix content' }] };
  },
  listPrompts: () => [{ name: 'greet', arguments: [{ name: 'who', required: true }] }],
  getPrompt: async (name, args) => {
    if (name !== 'greet') throw new Error('prompt_not_found');
    return { messages: [{ role: 'user', content: { type: 'text', text: 'Hello ' + args.who } }] };
  },
};
const server = { ...module.endpoints[0], module };
const auth = {
  clientId: 'mcp_matrix', scopes: ['mcp:read'], allowedOwners: [], allowedResources: ['default'],
  allowedTools: ['matrix:echo', 'matrix:progress'], authVersion: 1,
};
const env = {};
const request = (method, params, headers = {}, id = 1) => new Request('https://mcp.example/', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
});
const meta = (version = MODERN) => ({
  'io.modelcontextprotocol/protocolVersion': version,
  'io.modelcontextprotocol/clientCapabilities': {},
});
const modernHeaders = method => ({ 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method });

test('every declared legacy version completes the handshake flow', async () => {
  for (const version of LEGACY_VERSIONS) {
    const init = await processMcp(request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'legacy', version: '1' } }), env, auth, server);
    assert.equal((await init.json()).result.protocolVersion, version, version);
    const headers = { 'MCP-Protocol-Version': version };
    const list = await processMcp(request('tools/list', {}, headers), env, auth, server);
    assert.ok((await list.json()).result.tools.some(tool => tool.name === 'echo'), version);
    const call = await processMcp(request('tools/call', { name: 'echo', arguments: { value: version } }, headers), env, auth, server);
    assert.match((await call.json()).result.content[0].text, new RegExp('"echo":"' + version + '"'), version);
  }
});

test('the modern revision serves every primitive without a handshake', async () => {
  const discover = await processMcp(request('server/discover', { _meta: meta() }, modernHeaders('server/discover')), env, auth, server);
  const discoverBody = await discover.json();
  assert.deepEqual(discoverBody.result.supportedVersions.slice(0, 1), [MODERN]);
  assert.ok(discoverBody.result.capabilities.resources);
  assert.ok(discoverBody.result.capabilities.prompts);

  const list = await processMcp(request('tools/list', { _meta: meta() }, modernHeaders('tools/list')), env, auth, server);
  assert.equal((await list.json()).result.resultType, 'complete');

  const resources = await processMcp(request('resources/list', { _meta: meta() }, modernHeaders('resources/list')), env, auth, server);
  assert.equal((await resources.json()).result.resources[0].uri, 'note://matrix');
  const read = await processMcp(request('resources/read', { uri: 'note://matrix', _meta: meta() },
    { ...modernHeaders('resources/read'), 'Mcp-Name': 'note://matrix' }), env, auth, server);
  assert.equal((await read.json()).result.contents[0].text, 'matrix content');

  const prompts = await processMcp(request('prompts/list', { _meta: meta() }, modernHeaders('prompts/list')), env, auth, server);
  assert.equal((await prompts.json()).result.prompts[0].name, 'greet');
  const prompt = await processMcp(request('prompts/get', { name: 'greet', arguments: { who: 'Matrix' }, _meta: meta() },
    { ...modernHeaders('prompts/get'), 'Mcp-Name': 'greet' }), env, auth, server);
  assert.equal((await prompt.json()).result.messages[0].content.text, 'Hello Matrix');
});

test('the modern revision streams progress and keeps subscriptions open', async () => {
  const headers = { ...modernHeaders('tools/call'), 'Mcp-Name': 'progress' };
  const streamed = await processMcp(request('tools/call', {
    name: 'progress', arguments: {}, _meta: { ...meta(), progressToken: 'p-1' },
  }, headers), env, auth, server);
  assert.equal(streamed.headers.get('Content-Type'), 'text/event-stream');
  const events = [];
  let buffer = '';
  for await (const chunk of streamed.body) {
    buffer += new TextDecoder().decode(chunk);
    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const part = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (part.startsWith('data: ')) events.push(JSON.parse(part.slice(6)));
    }
  }
  const progress = events.filter(event => event.method === 'notifications/progress');
  assert.deepEqual(progress.map(event => event.params.progress), [1, 2]);
  assert.equal(progress[0].params.message, 'half');
  assert.ok(events.some(event => event.id === 1 && event.result.content), 'The final response closes the stream');

  const controller = new AbortController();
  const listen = await processMcp(new Request('https://mcp.example/', {
    method: 'POST', signal: controller.signal,
    headers: { 'Content-Type': 'application/json', ...modernHeaders('subscriptions/listen') },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'subscriptions/listen', params: { notifications: {}, _meta: meta() } }),
  }), env, auth, server);
  assert.equal(listen.headers.get('Content-Type'), 'text/event-stream');
  const reader = listen.body.getReader();
  const first = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
  assert.equal(first.method, 'notifications/subscriptions/acknowledged');
  assert.equal(first.params._meta['io.modelcontextprotocol/subscriptionId'], 9);
  controller.abort();
  assert.equal((await reader.read()).done, true);
});

test('unsupported versions are rejected with the supported list', async () => {
  const response = await processMcp(request('tools/list', { _meta: meta('1900-01-01') },
    { 'MCP-Protocol-Version': '1900-01-01', 'Mcp-Method': 'tools/list' }), env, auth, server);
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, -32022);
  assert.equal(body.error.data.requested, '1900-01-01');
  assert.ok(body.error.data.supported.includes(MODERN));
  for (const version of LEGACY_VERSIONS) assert.ok(body.error.data.supported.includes(version));
});
