import test from 'node:test';
import assert from 'node:assert/strict';
import { FederatedRouter, negotiateProtocolVersion } from '../src/core/federated-routing.ts';

test('protocol versions negotiate to the highest common version', () => {
  assert.equal(negotiateProtocolVersion(['2025-06-18', '2026-07-28'], ['2026-07-28', '2025-11-25']), '2026-07-28');
  assert.equal(negotiateProtocolVersion(['2025-03-26'], ['2026-07-28']), undefined);
  assert.equal(negotiateProtocolVersion(['bogus'], ['bogus']), undefined);
});

test('routing is deterministic and respects preferred nodes', () => {
  const router = new FederatedRouter();
  router.register({ nodeId: 'node-b', capability: 'stats.compute', capabilityVersion: '1.2.0', load: 0.2 });
  router.register({ nodeId: 'node-a', capability: 'stats.compute', capabilityVersion: '1.0.0', load: 0.1 });
  assert.deepEqual(router.route({ capability: 'stats.compute' }), { nodeId: 'node-a', capabilityVersion: '1.0.0' }, 'Lowest load wins');
  assert.deepEqual(router.route({ capability: 'stats.compute', preferredNode: 'node-b' }), { nodeId: 'node-b', capabilityVersion: '1.2.0' });
  assert.deepEqual(router.route({ capability: 'stats.compute', minVersion: '1.1.0' }), { nodeId: 'node-b', capabilityVersion: '1.2.0' });
});

test('version mismatch and missing providers are explicit', () => {
  const router = new FederatedRouter();
  assert.deepEqual(router.route({ capability: 'stats.compute' }), { reason: 'no_provider' });
  router.register({ nodeId: 'node-a', capability: 'stats.compute', capabilityVersion: '1.0.0' });
  assert.deepEqual(router.route({ capability: 'stats.compute', minVersion: '2.0.0' }), { reason: 'version_mismatch' });
});

test('withdrawal removes every route of a node', () => {
  const router = new FederatedRouter();
  router.register({ nodeId: 'node-a', capability: 'stats.compute', capabilityVersion: '1.0.0' });
  router.register({ nodeId: 'node-a', capability: 'knowledge.search', capabilityVersion: '1.0.0' });
  assert.equal(router.withdraw('node-a'), true);
  assert.equal(router.withdraw('node-a'), false);
  assert.deepEqual(router.route({ capability: 'stats.compute' }), { reason: 'no_provider' });
});
