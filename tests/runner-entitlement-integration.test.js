import test from 'node:test';
import assert from 'node:assert/strict';
import { ConnectorRegistry, DefaultExecutionEngine, ToolNotAuthorized } from '../src/core/execution.ts';
import { DefaultPolicyEngine } from '../src/core/policy.ts';
import { EntitlementEngine } from '../src/core/entitlements.ts';

const identity = {
  clientId: 'mcp_org_a', tenantId: 'default', scopes: ['mcp:read'], allowedResources: ['default'],
  allowedTools: ['stats:describe'], allowedOwners: [], authVersion: 1,
};
const context = { requestId: 'req_1', identity, resourceId: 'default' };

function statsConnector() {
  return {
    id: 'stats',
    describe: async () => ({ id: 'stats', name: 'Statistics', version: '1.0.0', capabilities: ['tools'] }),
    discoverTools: async () => [{
      toolId: 'stats:describe', connectorId: 'stats', name: 'describe', description: 'mean',
      inputSchema: { type: 'object', properties: { values: { type: 'array', items: { type: 'number' } } }, required: ['values'], additionalProperties: false },
      requiredPermissions: ['mcp:read'], risk: 'read',
    }],
    executeTool: async request => ({
      content: { mean: request.arguments.values.reduce((total, value) => total + value, 0) / request.arguments.values.length },
    }),
    checkHealth: async () => ({ healthy: true }),
  };
}

function harness() {
  const engine = new DefaultExecutionEngine(
    new ConnectorRegistry().register(statsConnector()), new DefaultPolicyEngine());
  const entitlements = new EntitlementEngine();
  const grant = entitlements.grant({ principalId: 'org-a', skillId: 'stats.describe', version: '1.0.0', quota: 1 });
  const call = async (who = identity) => {
    const check = entitlements.check('org-a', 'stats.describe', { version: '1.0.0' });
    if (!check.allowed) throw new Error('entitlement_denied:' + check.reason);
    const reservation = entitlements.reserve('org-a', 'stats.describe', 1, { version: '1.0.0' });
    if (!reservation.ok) throw new Error('entitlement_denied:' + reservation.reason);
    try {
      const result = await engine.execute(
        { toolId: 'stats:describe', connectorId: 'stats', toolName: 'describe', arguments: { values: [1, 2, 3, 4] } },
        { ...context, identity: who },
      );
      entitlements.commit(reservation.reservation.reservationId);
      return result;
    } catch (error) {
      entitlements.release(reservation.reservation.reservationId);
      throw error;
    }
  };
  return { call, entitlements, grant };
}

test('an entitled connector call executes once and is metered', async () => {
  const { call, entitlements, grant } = harness();
  const result = await call();
  assert.deepEqual(result.content, { mean: 2.5 });
  assert.equal(entitlements.get(grant.entitlementId).consumed, 1);
  await assert.rejects(call(), /entitlement_denied:insufficient_quota/);
  assert.equal(entitlements.get(grant.entitlementId).consumed, 1, 'A denied call consumes nothing');
});

test('a policy denial never consumes quota', async () => {
  const { call, entitlements, grant } = harness();
  const unauthorized = { ...identity, allowedTools: [] };
  await assert.rejects(call(unauthorized), ToolNotAuthorized);
  const entitlement = entitlements.get(grant.entitlementId);
  assert.equal(entitlement.consumed, 0);
  assert.equal(entitlement.reserved, 0, 'The reservation is released on failure');
  assert.equal((await call()).content.mean, 2.5, 'The quota is still usable afterwards');
});
