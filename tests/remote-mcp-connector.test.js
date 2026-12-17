import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { processMcp } from '../src/gateway/router.ts';
import { createRemoteMcpConnector } from '../src/connectors/remote-mcp.ts';
import { ContractViolation } from '../src/core/contracts.ts';

const mcpModule = {
  id: 'upstream', description: 'upstream', instructions: 'upstream',
  endpoints: [{
    id: 'default', path: '/', resourcePath: '',
    metadataPath: '/.well-known/oauth-protected-resource', name: 'upstream', title: 'Upstream',
  }],
  listTools: () => [{
    name: 'echo', description: 'echo',
    inputSchema: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false },
  }],
  callTool: async (name, args) => ({ tool: name, echo: args.value ?? null }),
};
const mcpServer = { ...mcpModule.endpoints[0], module: mcpModule };
const auth = {
  clientId: 'c', scopes: ['mcp:read'], allowedOwners: [], allowedResources: ['default'],
  allowedTools: ['upstream:echo'], authVersion: 0,
};
const identity = {
  clientId: 'c', tenantId: 'default', scopes: ['mcp:read'], allowedResources: ['default'],
  allowedTools: ['upstream:echo'], allowedOwners: [], authVersion: 0,
};
const context = { requestId: 'r', identity, resourceId: 'default' };
const credentials = {
  async resolve() {
    return { connectorId: 'remote', subject: 'remote-mcp', async withValue(use) { return use('secret-token'); } };
  },
};

async function startUpstream(seen) {
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    seen.push({ authorization: request.headers.authorization, method: request.headers['mcp-method'] });
    const forwarded = new Request('http://127.0.0.1:' + server.address().port + request.url, {
      method: request.method, headers: request.headers, body: Buffer.concat(chunks),
    });
    const result = await processMcp(forwarded, {}, auth, mcpServer);
    const headers = {};
    result.headers.forEach((value, key) => { headers[key] = value; });
    response.writeHead(result.status, headers);
    response.end(Buffer.from(await result.arrayBuffer()));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port + '/', close: () => new Promise(resolve => server.close(resolve)) };
}

test('an upstream MCP server is discovered and invoked through the connector', async () => {
  const seen = [];
  const upstream = await startUpstream(seen);
  try {
    const connector = createRemoteMcpConnector({ id: 'remote', name: 'Remote Upstream', endpoint: upstream.url, credentials });
    assert.deepEqual(await connector.describe(), { id: 'remote', name: 'Remote Upstream', version: '1.0.0', capabilities: ['tools'] });
    assert.deepEqual(await connector.checkHealth(), { healthy: true, details: 'upstream_reachable' });
    const tools = await connector.discoverTools();
    assert.ok(tools.some(tool => tool.toolId === 'remote:echo'));
    assert.ok(tools.every(tool => tool.connectorId === 'remote' && tool.toolId.startsWith('remote:')));
    const echo = tools.find(tool => tool.toolId === 'remote:echo');
    assert.equal(tools[0].connectorId, 'remote');
    assert.equal(echo.connectorId, 'remote');
    const result = await connector.executeTool(
      { toolId: 'remote:echo', connectorId: 'remote', toolName: 'echo', arguments: { value: 'hi' } }, context);
    assert.match(result.content.content[0].text, /"echo":"hi"/);
    assert.equal(seen[0].authorization, 'Bearer secret-token', 'Credentials are sent only as a bearer header');
    await assert.rejects(connector.executeTool(
      { toolId: 'other:echo', connectorId: 'remote', toolName: 'echo', arguments: {} }, context), ContractViolation);
  } finally {
    await upstream.close();
  }
});

test('the upstream endpoint is guarded and failures stay bounded', async () => {
  assert.throws(() => createRemoteMcpConnector({ id: 'remote', name: 'X', endpoint: 'http://example.com/mcp' }),
    /unsafe endpoint/, 'A public plaintext upstream is rejected');
  const closed = createServer();
  await new Promise(resolve => closed.listen(0, '127.0.0.1', resolve));
  const deadUrl = 'http://127.0.0.1:' + closed.address().port + '/';
  await new Promise(resolve => closed.close(resolve));
  const connector = createRemoteMcpConnector({ id: 'remote', name: 'Dead', endpoint: deadUrl });
  assert.deepEqual(await connector.checkHealth(), { healthy: false, details: 'upstream_unavailable' });
  await assert.rejects(connector.discoverTools(), /upstream_unreachable/);
});
