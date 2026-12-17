import test from 'node:test';
import assert from 'node:assert/strict';
import { DefaultPolicyEngine } from '../src/core/policy.ts';
import { ConnectorRegistry, DefaultExecutionEngine, InvalidToolArguments, ToolNotAuthorized } from '../src/core/execution.ts';

const identity = {
  clientId: 'mcp_test', tenantId: 'default', scopes: ['mcp:read'],
  allowedResources: ['default'], allowedTools: ['demo:echo'], allowedOwners: ['acme'], authVersion: 1,
};
const context = { requestId: 'req_1', identity, resourceId: 'default' };

function connector(calls) {
  return {
    id: 'demo',
    describe: async () => ({ id: 'demo', name: 'Demo', version: '1', capabilities: ['tools'] }),
    discoverTools: async () => [{
      toolId: 'demo:echo', connectorId: 'demo', name: 'echo', description: 'echo',
      inputSchema: {
        type: 'object',
        properties: { value: { type: 'string', minLength: 2 } },
        required: ['value'],
        additionalProperties: false,
      },
      requiredPermissions: ['mcp:read'],
      risk: 'read',
    }],
    executeTool: async request => { calls.push(request); return { content: { ok: true } }; },
    checkHealth: async () => ({ healthy: true }),
  };
}

test('policy enforces scope, resource, tool, owner and write boundaries', async () => {
  const policy = new DefaultPolicyEngine();
  assert.equal((await policy.evaluate({ identity, resourceId: 'default' })).allowed, true);
  assert.equal((await policy.evaluate({ identity: { ...identity, scopes: [] }, resourceId: 'default' })).reason, 'insufficient_scope');
  assert.equal((await policy.evaluate({ identity, resourceId: 'github' })).reason, 'resource_not_authorized');
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', toolId: 'demo:write' })).reason, 'tool_not_authorized');
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', owner: 'other' })).reason, 'owner_not_authorized');
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', action: 'write' })).reason, 'write_scope_missing');
});

test('execution validates declaration and arguments before calling the connector', async () => {
  const calls = [];
  const engine = new DefaultExecutionEngine(new ConnectorRegistry().register(connector(calls)), new DefaultPolicyEngine());

  await assert.rejects(() => engine.execute({ toolId: 'demo:missing', connectorId: 'demo', toolName: 'missing', arguments: {} }, context), ToolNotAuthorized);
  await assert.rejects(() => engine.execute({ toolId: 'demo:echo', connectorId: 'demo', toolName: 'echo', arguments: { value: 'x' } }, context), InvalidToolArguments);
  await assert.rejects(() => engine.execute({ toolId: 'demo:echo', connectorId: 'demo', toolName: 'echo', arguments: { value: 'ok', extra: 1 } }, context), InvalidToolArguments);
  await assert.rejects(() => engine.execute({ toolId: 'demo:echo', connectorId: 'unknown', toolName: 'echo', arguments: { value: 'ok' } }, context));
  assert.equal(calls.length, 0, 'no connector may run before validation succeeds');

  const result = await engine.execute({ toolId: 'demo:echo', connectorId: 'demo', toolName: 'echo', arguments: { value: 'ok' } }, context);
  assert.deepEqual(result.content, { ok: true });
  assert.equal(calls.length, 1);
});

test('connector registry rejects duplicate identities', () => {
  const registry = new ConnectorRegistry().register(connector([]));
  assert.throws(() => registry.register(connector([])), /duplicate connector/);
});

test('connector lifecycle controls reachability, health and upgrades', async () => {
  const calls = [];
  const registry = new ConnectorRegistry().register(connector(calls));
  assert.equal(registry.isEnabled('demo'), true);
  registry.disable('demo');
  assert.equal(registry.isEnabled('demo'), false);
  assert.equal(registry.get('demo'), undefined, 'Disabled connectors are unreachable');
  assert.deepEqual(registry.list(), []);
  registry.enable('demo');
  assert.ok(registry.get('demo'));
  assert.deepEqual(await registry.health('demo'), { healthy: true });
  await assert.rejects(registry.health('missing'), /unknown connector/);

  const upgraded = {
    ...connector(calls),
    describe: async () => ({ id: 'demo', name: 'Demo', version: '2', capabilities: ['tools'] }),
  };
  assert.deepEqual(await registry.upgrade(upgraded), { previousVersion: '1', version: '2' });
  assert.equal((await registry.get('demo').describe()).version, '2');

  const unhealthy = {
    ...connector(calls),
    checkHealth: async () => ({ healthy: false, details: 'database_unavailable' }),
    describe: async () => ({ id: 'demo', name: 'Demo', version: '3', capabilities: [] }),
  };
  await assert.rejects(registry.upgrade(unhealthy), /connector_unhealthy/);
  assert.equal((await registry.get('demo').describe()).version, '2', 'A failed upgrade keeps the current connector');
  assert.throws(() => registry.disable('missing'), /unknown connector/);
});
