import test from 'node:test';
import assert from 'node:assert/strict';
import { decideDisclosure, validateDisclosure } from '../src/core/ip-boundary.ts';

const disclosure = {
  capabilityId: 'pharma.similarity_factor', version: '1.0.0',
  policies: [
    { asset: 'source-code', level: 'never' },
    { asset: 'prompt', level: 'never' },
    { asset: 'internal-rule', level: 'never' },
    { asset: 'knowledge', level: 'summary' },
    { asset: 'configuration', level: 'owner-only' },
    { asset: 'model-weights', level: 'interface' },
  ],
};
const owner = { principalId: 'org-a', owner: 'org-a' };
const caller = { principalId: 'org-b', owner: 'org-a' };

test('undeclared assets are denied by default', () => {
  assert.doesNotThrow(() => validateDisclosure(disclosure));
  assert.deepEqual(decideDisclosure(disclosure, 'training-data', owner), { allowed: false, reason: 'not_declared' });
});

test('never is absolute, owner-only is scoped, metadata is bounded', () => {
  assert.deepEqual(decideDisclosure(disclosure, 'source-code', owner), { allowed: false, reason: 'never' });
  assert.deepEqual(decideDisclosure(disclosure, 'configuration', owner), { allowed: true });
  assert.deepEqual(decideDisclosure(disclosure, 'configuration', caller), { allowed: false, reason: 'owner_only' });
  assert.deepEqual(decideDisclosure(disclosure, 'knowledge', caller), { allowed: true });
  assert.deepEqual(decideDisclosure(disclosure, 'model-weights', caller), { allowed: true });
});

test('invalid declarations and requests fail closed', () => {
  assert.throws(() => validateDisclosure({ ...disclosure, capabilityId: '' }), /invalid_capability_id/);
  assert.throws(() => validateDisclosure({ ...disclosure, policies: [{ asset: 'nope', level: 'never' }] }), /invalid_asset/);
  assert.throws(() => validateDisclosure({ ...disclosure, policies: [{ asset: 'prompt', level: 'sometimes' }] }), /invalid_level/);
  assert.throws(() => validateDisclosure({ ...disclosure, policies: [{ asset: 'prompt', level: 'never' }, { asset: 'prompt', level: 'summary' }] }), /duplicate_asset/);
  assert.deepEqual(decideDisclosure(disclosure, 'knowledge', null), { allowed: false, reason: 'invalid_request' });
});
