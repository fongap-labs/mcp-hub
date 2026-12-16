import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeTrustRegistry } from '../src/core/node-trust.ts';

const node = (overrides = {}) => ({
  nodeId: 'homeserver-1', kind: 'homeserver', publicKeyFingerprint: 'a'.repeat(64),
  capabilities: ['stats.compute', 'knowledge.search'], ...overrides,
});

test('trusted nodes are authorized per capability', () => {
  const registry = new NodeTrustRegistry({ now: () => 100 });
  const registered = registry.register(node());
  assert.equal(registered.state, 'trusted');
  assert.equal(registered.registeredAt, 100);
  assert.ok(Object.isFrozen(registered));
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').allowed, true);
  assert.equal(registry.authorize('homeserver-1', 'model.inference').reason, 'capability_missing');
  assert.equal(registry.authorize('missing', 'stats.compute').reason, 'unknown_node');
});

test('suspension is reversible, revocation is final', () => {
  const registry = new NodeTrustRegistry();
  registry.register(node());
  registry.suspend('homeserver-1');
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').reason, 'suspended');
  registry.restore('homeserver-1');
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').allowed, true);
  registry.revoke('homeserver-1');
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').reason, 'revoked');
  assert.throws(() => registry.restore('homeserver-1'), /invalid_node_transition/);
  assert.throws(() => registry.rotateKey('homeserver-1', 'b'.repeat(64)), /invalid_node_transition/);
});

test('expiry and key rotation are enforced', () => {
  let now = 0;
  const registry = new NodeTrustRegistry({ now: () => now });
  registry.register(node({ expiresAt: 1000 }));
  now = 999;
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').allowed, true);
  now = 1000;
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').reason, 'expired');
  const rotated = registry.rotateKey('homeserver-1', 'b'.repeat(64));
  assert.equal(rotated.publicKeyFingerprint, 'b'.repeat(64));
});

test('invalid declarations fail closed', () => {
  const registry = new NodeTrustRegistry();
  assert.throws(() => registry.register(node({ nodeId: '' })), /invalid_node_id/);
  assert.throws(() => registry.register(node({ kind: 'cloud' })), /invalid_kind/);
  assert.throws(() => registry.register(node({ publicKeyFingerprint: 'xyz' })), /invalid_public_key_fingerprint/);
  assert.throws(() => registry.register(node({ capabilities: [] })), /invalid_capabilities/);
  assert.throws(() => registry.register(node({ capabilities: ['a', 'a'] })), /invalid_capabilities/);
  assert.throws(() => registry.register(node({ expiresAt: -1 })), /invalid_expiry/);
  registry.register(node());
  assert.throws(() => registry.register(node()), /duplicate_node/);
});
