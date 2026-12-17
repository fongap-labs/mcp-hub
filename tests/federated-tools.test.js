import test from 'node:test';
import assert from 'node:assert/strict';
import { FederatedToolRegistry } from '../src/core/federated-tools.ts';
import { NodeTrustRegistry } from '../src/core/node-trust.ts';

const trustWith = () => {
  const trust = new NodeTrustRegistry({ now: () => 0 });
  trust.register({ nodeId: 'homeserver-1', kind: 'homeserver', publicKeyFingerprint: 'a'.repeat(64), capabilities: ['stats.compute'] });
  trust.register({ nodeId: 'remote-2', kind: 'remote', publicKeyFingerprint: 'b'.repeat(64), capabilities: ['knowledge.search'] });
  return trust;
};
const tool = (name, capability) => ({ name, description: name + ' tool', capability });

test('namespaced discovery never shadows tools with the same name', () => {
  const registry = new FederatedToolRegistry(trustWith());
  registry.publish({ nodeId: 'homeserver-1', tools: [tool('search', 'stats.compute')] });
  registry.publish({ nodeId: 'remote-2', tools: [tool('search', 'knowledge.search')] });
  assert.deepEqual(registry.discover().map(entry => entry.qualifiedId), ['homeserver-1:search', 'remote-2:search']);
  assert.equal(registry.resolve('homeserver-1:search').capability, 'stats.compute');
  assert.equal(registry.resolve('remote-2:search').capability, 'knowledge.search');
  assert.equal(registry.resolve('other:search'), undefined);
});

test('untrusted, suspended or revoked nodes disappear from discovery and resolution', () => {
  const trust = trustWith();
  const registry = new FederatedToolRegistry(trust);
  registry.publish({ nodeId: 'homeserver-1', tools: [tool('search', 'stats.compute')] });
  assert.equal(registry.discover().length, 1);
  trust.suspend('homeserver-1');
  assert.equal(registry.discover().length, 0);
  assert.equal(registry.resolve('homeserver-1:search'), undefined);
  trust.restore('homeserver-1');
  assert.equal(registry.discover().length, 1);
  trust.revoke('homeserver-1');
  assert.equal(registry.discover().length, 0);
  assert.equal(registry.withdraw('homeserver-1'), true);
});

test('discovery filters by capability and authorized tool ids', () => {
  const registry = new FederatedToolRegistry(trustWith());
  registry.publish({ nodeId: 'homeserver-1', tools: [tool('a', 'stats.compute'), tool('b', 'stats.compute')] });
  registry.publish({ nodeId: 'remote-2', tools: [tool('c', 'knowledge.search')] });
  assert.deepEqual(registry.discover({ capability: 'stats.compute' }).map(entry => entry.qualifiedId), ['homeserver-1:a', 'homeserver-1:b']);
  assert.deepEqual(registry.discover({ allowedTools: ['remote-2:c'] }).map(entry => entry.qualifiedId), ['remote-2:c']);
});

test('invalid catalogs fail closed', () => {
  const registry = new FederatedToolRegistry(trustWith());
  assert.throws(() => registry.publish({ nodeId: '', tools: [tool('a', 'stats.compute')] }), /invalid_node_id/);
  assert.throws(() => registry.publish({ nodeId: 'homeserver-1', tools: [] }), /invalid_tools/);
  assert.throws(() => registry.publish({ nodeId: 'homeserver-1', tools: [tool('a', 'stats.compute'), tool('a', 'stats.compute')] }), /invalid_or_duplicate_tool/);
  assert.throws(() => registry.publish({ nodeId: 'homeserver-1', tools: [{ name: 'a', description: 'x', capability: 'BAD' }] }), /invalid_capability/);
});
