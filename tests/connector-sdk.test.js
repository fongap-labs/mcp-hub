import test from 'node:test';
import assert from 'node:assert/strict';
import { ContractViolation } from '../src/core/contracts.ts';
import { defineConnector } from '../src/core/connector-sdk.ts';
import { ConnectorRegistry, DefaultExecutionEngine } from '../src/core/execution.ts';
import { DefaultPolicyEngine } from '../src/core/policy.ts';

const tool = (overrides = {}) => ({
  toolId: 'sdk:echo', connectorId: 'sdk', name: 'echo', description: 'echo',
  inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
  requiredPermissions: ['mcp:read'], risk: 'read', ...overrides,
});

const definition = (overrides = {}) => ({
  id: 'sdk', name: 'SDK Connector', version: '1.0.0', tools: [tool()],
  execute: async request => ({ content: { echoed: request.arguments.value } }),
  ...overrides,
});

test('a declared connector is frozen and executes only its own tools', async () => {
  const connector = defineConnector(definition());
  assert.equal(connector.id, 'sdk');
  assert.deepEqual(await connector.describe(), { id: 'sdk', name: 'SDK Connector', version: '1.0.0', capabilities: ['tools'] });
  const tools = await connector.discoverTools();
  assert.equal(tools.length, 1);
  assert.ok(Object.isFrozen(tools[0]));
  assert.deepEqual(await connector.checkHealth(), { healthy: true });
  const context = { requestId: 'r', resourceId: 'default', identity: {} };
  await assert.rejects(connector.executeTool({ connectorId: 'other', toolId: 'sdk:echo', toolName: 'echo', arguments: {} }, context), ContractViolation);
  await assert.rejects(connector.executeTool({ connectorId: 'sdk', toolId: 'sdk:other', toolName: 'other', arguments: {} }, context), ContractViolation);
  assert.deepEqual(
    (await connector.executeTool({ connectorId: 'sdk', toolId: 'sdk:echo', toolName: 'echo', arguments: { value: 'hi' } }, context)).content,
    { echoed: 'hi' });
});

test('invalid definitions are rejected at construction', () => {
  assert.throws(() => defineConnector(definition({ id: '' })), /invalid connector identity/);
  assert.throws(() => defineConnector(definition({ tools: [] })), /invalid tools/);
  assert.throws(() => defineConnector(definition({ tools: [tool(), tool()] })), /duplicate or invalid tool/);
  assert.throws(() => defineConnector(definition({ tools: [tool({ connectorId: 'other' })] })), /tool connector mismatch/);
  assert.throws(() => defineConnector(definition({ execute: null })), /invalid execute/);
  assert.throws(() => defineConnector(definition({ checkHealth: 'yes' })), /invalid health check/);
});

test('SDK connectors plug into the unified execution engine', async () => {
  const calls = [];
  const connector = defineConnector(definition({
    execute: async request => { calls.push(request); return { content: { ok: true } }; },
  }));
  const engine = new DefaultExecutionEngine(new ConnectorRegistry().register(connector), new DefaultPolicyEngine());
  const identity = {
    clientId: 'c', tenantId: 'default', scopes: ['mcp:read'], allowedResources: ['default'],
    allowedTools: ['sdk:echo'], allowedOwners: [], authVersion: 1,
  };
  const result = await engine.execute(
    { toolId: 'sdk:echo', connectorId: 'sdk', toolName: 'echo', arguments: { value: 'ok' } },
    { requestId: 'r', identity, resourceId: 'default' });
  assert.deepEqual(result.content, { ok: true });
  assert.equal(calls.length, 1);
});
