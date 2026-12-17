import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpenApiConnector } from '../src/connectors/openapi.ts';
import { ContractViolation } from '../src/core/contracts.ts';

const document = {
  openapi: '3.1.0',
  info: { title: 'Demo API', version: '1.0.0' },
  servers: [{ url: 'https://api.example.com/v1' }],
  paths: {
    '/items/{id}': {
      get: {
        operationId: 'getItem',
        summary: 'Read one item',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'expand', in: 'query', schema: { type: 'boolean' } },
        ],
      },
    },
    '/items': {
      post: {
        summary: 'Create an item',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } },
      },
    },
  },
};
const identity = {
  clientId: 'c', tenantId: 'default', scopes: ['mcp:read'], allowedResources: ['default'],
  allowedTools: [], allowedOwners: [], authVersion: 0,
};
const context = { requestId: 'r', identity, resourceId: 'default' };

test('operations become tools with declared input schemas', async () => {
  const connector = createOpenApiConnector({ id: 'demo', name: 'Demo API', document });
  assert.deepEqual((await connector.describe()).capabilities, ['tools']);
  const tools = await connector.discoverTools();
  assert.deepEqual(tools.map(tool => tool.toolId), ['demo:getItem', 'demo:post_items']);
  const get = tools.find(tool => tool.name === 'getItem');
  assert.deepEqual(get.inputSchema.required, ['id']);
  assert.equal(get.inputSchema.properties.expand.type, 'boolean');
  assert.equal(get.risk, 'read');
  const post = tools.find(tool => tool.name === 'post_items');
  assert.deepEqual(post.inputSchema.required, ['body']);
  assert.equal(post.risk, 'write');
});

test('execution stays on the declared base URL and encodes path values', async () => {
  const requests = [];
  const network = {
    fetch: async (url, init) => {
      requests.push({ url: String(url), method: init.method, body: init.body });
      return Response.json({ ok: true });
    },
  };
  const connector = createOpenApiConnector({ id: 'demo', name: 'Demo API', document, network });
  const get = await connector.executeTool(
    { toolId: 'demo:getItem', connectorId: 'demo', toolName: 'getItem', arguments: { id: 'a/../b', expand: true } }, context);
  assert.deepEqual(get.content, { ok: true });
  assert.equal(requests[0].url, 'https://api.example.com/v1/items/a%2F..%2Fb?expand=true');
  assert.equal(requests[0].method, 'GET');
  await connector.executeTool(
    { toolId: 'demo:post_items', connectorId: 'demo', toolName: 'post_items', arguments: { body: { name: 'x' } } }, context);
  assert.equal(requests[1].method, 'POST');
  assert.equal(requests[1].body, '{"name":"x"}');
});

test('undeclared arguments and unknown tools are rejected before any request', async () => {
  const requests = [];
  const network = { fetch: async () => { requests.push(1); return Response.json({}); } };
  const connector = createOpenApiConnector({ id: 'demo', name: 'Demo API', document, network });
  await assert.rejects(connector.executeTool(
    { toolId: 'demo:getItem', connectorId: 'demo', toolName: 'getItem', arguments: { id: '1', extra: 'x' } }, context), ContractViolation);
  await assert.rejects(connector.executeTool(
    { toolId: 'demo:other', connectorId: 'demo', toolName: 'other', arguments: {} }, context), ContractViolation);
  await assert.rejects(connector.executeTool(
    { toolId: 'demo:getItem', connectorId: 'demo', toolName: 'getItem', arguments: {} }, context), /missing path parameter/);
  assert.equal(requests.length, 0);
});

test('unsafe or malformed documents are rejected', () => {
  assert.throws(() => createOpenApiConnector({ id: 'demo', name: 'Demo', document: { openapi: '3.0.0', paths: {}, servers: [{ url: 'https://x.example' }] } }), /openapi_has_no_operations/);
  assert.throws(() => createOpenApiConnector({ id: 'demo', name: 'Demo', document: { openapi: '2.0', paths: {} } }), /invalid_openapi_document/);
  assert.throws(() => createOpenApiConnector({ id: 'demo', name: 'Demo', document: { ...document, servers: [{ url: 'http://example.com' }] } }), /unsafe_openapi_server/);
  assert.throws(() => createOpenApiConnector({ id: 'Bad Id', name: 'Demo', document }), /invalid connector id/);
});
