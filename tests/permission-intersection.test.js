import test from 'node:test';
import assert from 'node:assert/strict';
import { intersectPermissions } from '../src/core/permission-intersection.ts';

const layers = (overrides = {}) => ({
  client: { allowedTools: ['node-1:search'], allowedOwners: ['acme'], scopes: ['mcp:read'], maxDataClassification: 'L2', ...(overrides.client ?? {}) },
  node: { nodeId: 'node-1', trust: 'trusted', capabilities: ['stats.compute'], maxDataClassification: 'L3', ...(overrides.node ?? {}) },
  tool: { qualifiedId: 'node-1:search', capability: 'stats.compute', requiredPermissions: ['mcp:read'], dataClassification: 'L2', owner: 'acme', ...(overrides.tool ?? {}) },
});

test('all layers must agree', () => {
  const allowed = intersectPermissions(layers());
  assert.equal(allowed.allowed, true);
  assert.deepEqual(allowed.reasons, []);
  assert.equal(allowed.dataClassification, 'L2');
});

test('any failing layer denies the call', () => {
  const cases = [
    [{ node: { trust: 'suspended' } }, 'node_untrusted'],
    [{ client: { allowedTools: [] } }, 'tool_not_authorized'],
    [{ node: { capabilities: [] } }, 'capability_not_granted'],
    [{ client: { allowedOwners: ['other'] } }, 'owner_not_authorized'],
    [{ tool: { requiredPermissions: ['mcp:read', 'mcp:write'] } }, 'missing_scope'],
    [{ tool: { dataClassification: 'L3' }, client: { maxDataClassification: 'L2' } }, 'classification_exceeds_client'],
    [{ tool: { dataClassification: 'L4' }, node: { maxDataClassification: 'L3' } }, 'classification_exceeds_node'],
  ];
  for (const [override, reason] of cases) {
    const result = intersectPermissions(layers(override));
    assert.equal(result.allowed, false, reason);
    assert.ok(result.reasons.includes(reason), reason + ': ' + result.reasons.join(','));
  }
});

test('classification caps only narrow, they never lower the reported level', () => {
  const result = intersectPermissions(layers({
    tool: { dataClassification: 'L4' }, client: { maxDataClassification: 'L1' }, node: { maxDataClassification: 'L1' },
  }));
  assert.equal(result.allowed, false);
  assert.equal(result.dataClassification, 'L4', 'The effective level stays the strictest input');
  assert.deepEqual(result.missingScopes, []);
});

test('missing scopes are sorted and de-duplicated', () => {
  const result = intersectPermissions(layers({
    tool: { requiredPermissions: ['mcp:write', 'mcp:read', 'mcp:write'] }, client: { scopes: [] },
  }));
  assert.deepEqual(result.missingScopes, ['mcp:read', 'mcp:write']);
});
