import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeTrustRegistry } from '../src/core/node-trust.ts';

const node = (nodeId, overrides = {}) => ({
  nodeId, kind: 'remote', publicKeyFingerprint: nodeId.slice(-1).repeat(64),
  capabilities: ['stats.compute'], ...overrides,
});

test('a partition suspends trust; recovery restores it', () => {
  let now = 0;
  const trust = new NodeTrustRegistry({ now: () => now });
  trust.register(node('node-a'));
  assert.equal(trust.authorize('node-a', 'stats.compute').allowed, true);

  // Partition: the node is unreachable, so its trust is suspended.
  trust.suspend('node-a');
  assert.equal(trust.authorize('node-a', 'stats.compute').reason, 'suspended');
  now += 60000;

  // Recovery: the node reconnects and trust is restored.
  trust.restore('node-a');
  assert.equal(trust.authorize('node-a', 'stats.compute').allowed, true);
});

test('a long partition keeps unrelated nodes serving', () => {
  let now = 0;
  const trust = new NodeTrustRegistry({ now: () => now });
  trust.register(node('node-a'));
  trust.register(node('node-b'));
  trust.suspend('node-a');
  now += 3600000;
  assert.equal(trust.authorize('node-a', 'stats.compute').allowed, false);
  assert.equal(trust.authorize('node-b', 'stats.compute').allowed, true, 'Isolation is per node');
});

test('recovery never resurrects a revoked or expired node', () => {
  let now = 0;
  const trust = new NodeTrustRegistry({ now: () => now });
  trust.register(node('node-a'));
  trust.register(node('node-c', { expiresAt: 100 }));

  // During the partition node-a is revoked and node-c's grant expires.
  trust.revoke('node-a');
  now = 200;

  assert.throws(() => trust.restore('node-a'), /invalid_node_transition/, 'Revocation is final');
  assert.equal(trust.authorize('node-a', 'stats.compute').reason, 'revoked');
  assert.equal(trust.authorize('node-c', 'stats.compute').reason, 'expired');
});
