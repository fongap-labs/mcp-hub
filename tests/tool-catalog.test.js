import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolCatalog, catalogDigest, diffCatalogs, toolsListChanged } from '../src/core/tool-catalog.ts';

const tool = (name, overrides = {}) => ({
  toolId: 'svc:' + name, connectorId: 'svc', name, description: name + ' tool',
  inputSchema: { type: 'object', properties: { value: { type: 'string' } } },
  requiredPermissions: ['mcp:read'], risk: 'read', ...overrides,
});

test('the digest is order-independent and sensitive to declaration changes', () => {
  const a = [tool('one'), tool('two')];
  assert.equal(catalogDigest(a), catalogDigest([a[1], a[0]]), 'Order does not matter');
  assert.notEqual(catalogDigest(a), catalogDigest([tool('one'), tool('two', { description: 'changed' })]));
  assert.notEqual(catalogDigest([tool('one')]), catalogDigest([tool('one'), tool('two')]));
  assert.equal(catalogDigest(a).length, 8);
});

test('catalog versions bump only on real changes and notify after the first discovery', () => {
  const catalog = new ToolCatalog();
  const first = catalog.update('svc', [tool('one')]);
  assert.equal(first.snapshot.version, 1);
  assert.deepEqual(first.diff.added, ['svc:one']);
  assert.equal(first.notify, false, 'The first discovery answers a request');
  const same = catalog.update('svc', [tool('one')]);
  assert.equal(same.snapshot.version, 1);
  assert.equal(same.notify, false);
  const changed = catalog.update('svc', [tool('one'), tool('two')]);
  assert.equal(changed.snapshot.version, 2);
  assert.deepEqual(changed.diff.added, ['svc:two']);
  assert.equal(changed.notify, true);
  assert.deepEqual(catalog.update('svc', [tool('one'), tool('two')]).diff,
    { added: [], removed: [], changed: [], unchanged: 2 });
  assert.equal(catalog.acknowledge('svc'), 2);
  assert.equal(catalog.get('svc').pendingNotification, false);
  assert.throws(() => catalog.acknowledge('missing'), /unknown_connector/);
});

test('diff reports removed and changed tools and catalogs stay independent', () => {
  const previous = [tool('one'), tool('two'), tool('three')];
  const next = [tool('one', { risk: 'write' }), tool('three'), tool('four')];
  assert.deepEqual(diffCatalogs(previous, next),
    { added: ['svc:four'], removed: ['svc:two'], changed: ['svc:one'], unchanged: 1 });
  const catalog = new ToolCatalog();
  catalog.update('a', [tool('one')]);
  catalog.update('b', [tool('one')]);
  assert.deepEqual(catalog.list().map(snapshot => snapshot.connectorId), ['a', 'b']);
  assert.throws(() => catalog.update('Bad Id', []), /invalid_connector_id/);
});

test('the list-changed notification carries the catalog version', () => {
  assert.deepEqual(toolsListChanged('svc', 3), {
    jsonrpc: '2.0', method: 'notifications/tools/list_changed',
    params: { _meta: { 'io.modelcontextprotocol/catalogVersion': 3, 'io.modelcontextprotocol/connectorId': 'svc' } },
  });
  assert.throws(() => toolsListChanged('svc', 0), /invalid_version/);
});
