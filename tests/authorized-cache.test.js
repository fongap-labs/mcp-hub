import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthorizedCache, authorizationCacheKey } from '../src/core/authorized-cache.ts';

const scope = {
  tenantId: 'default', clientId: 'client-a', authVersion: 1,
  resourceId: 'github', toolId: 'github:repo', owner: 'Acme',
};

test('the same authorization scope hits the cache', () => {
  let now = 0;
  const cache = new AuthorizedCache({ ttlMs: 1000, now: () => now });
  cache.set(scope, 'value');
  assert.equal(cache.get({ ...scope, owner: 'acme' }), 'value', 'Owner comparison is case-insensitive');
  now = 1000;
  assert.equal(cache.get(scope), undefined, 'Expired entries are not served');
});

test('every authorization dimension isolates entries', () => {
  const cache = new AuthorizedCache();
  cache.set(scope, 'value');
  const variants = [
    { ...scope, tenantId: 'other' },
    { ...scope, clientId: 'client-b' },
    { ...scope, authVersion: 2 },
    { ...scope, resourceId: 'stats' },
    { ...scope, toolId: 'github:issue' },
    { ...scope, owner: 'Other' },
    { ...scope, dataClassification: 'L3' },
  ];
  for (const variant of variants) assert.equal(cache.get(variant), undefined, JSON.stringify(variant));
  cache.set({ ...scope, dataClassification: 'L3' }, 'classified');
  assert.equal(cache.get(scope), 'value', 'Adding a classification does not overwrite the unclassified entry');
});

test('revocation purges a client and keys stay unambiguous', () => {
  const cache = new AuthorizedCache({ maxEntries: 10 });
  cache.set(scope, 'a');
  cache.set({ ...scope, clientId: 'client-b' }, 'b');
  assert.equal(cache.purgeClient('client-a'), 1);
  assert.equal(cache.get(scope), undefined);
  assert.equal(cache.get({ ...scope, clientId: 'client-b' }), 'b');
  assert.notEqual(
    authorizationCacheKey({ ...scope, toolId: 'a:b' }),
    authorizationCacheKey({ ...scope, toolId: 'a', owner: 'b' }),
  );
});

test('entries are bounded', () => {
  const cache = new AuthorizedCache({ maxEntries: 2 });
  cache.set({ ...scope, clientId: '1' }, 1);
  cache.set({ ...scope, clientId: '2' }, 2);
  cache.set({ ...scope, clientId: '3' }, 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.get({ ...scope, clientId: '1' }), undefined);
});
