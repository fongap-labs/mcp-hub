import test from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeRegistry } from '../src/core/knowledge.ts';

const asset = (overrides = {}) => ({
  assetId: 'pharma.dissolution.guide', version: '1.0.0', kind: 'document',
  owner: 'org-a', source: 'internal-vault:docs/dissolution.md',
  authorizedPrincipals: ['org-a'], dataClassification: 'L3',
  allowedAccess: ['controlled-search', 'redacted-summary'], ...overrides,
});

test('assets require explicit authorization and access modes', () => {
  const registry = new KnowledgeRegistry();
  const registered = registry.register(asset());
  assert.equal(registered.state, 'active');
  assert.ok(Object.isFrozen(registered));
  assert.equal(registry.authorize({ principalId: 'org-a', assetId: 'pharma.dissolution.guide', access: 'controlled-search' }).allowed, true);
  assert.equal(registry.authorize({ principalId: 'org-b', assetId: 'pharma.dissolution.guide', access: 'controlled-search' }).reason, 'not_authorized');
  assert.equal(registry.authorize({ principalId: 'org-a', assetId: 'pharma.dissolution.guide', access: 'raw' }).reason, 'access_not_allowed', 'Raw export is never implied');
});

test('versions resolve exactly or to the most recently registered active version', () => {
  const registry = new KnowledgeRegistry();
  registry.register(asset({ version: '1.0.0' }));
  registry.register(asset({ version: '1.10.0' }));
  registry.register(asset({ version: '1.2.0' }));
  assert.equal(registry.authorize({ principalId: 'org-a', assetId: 'pharma.dissolution.guide', access: 'controlled-search' }).asset.version, '1.2.0',
    'Registration order decides; no lexical version comparison is implied');
  assert.equal(registry.authorize({ principalId: 'org-a', assetId: 'pharma.dissolution.guide', access: 'controlled-search', version: '1.10.0' }).asset.version, '1.10.0');
  assert.equal(registry.authorize({ principalId: 'org-a', assetId: 'pharma.dissolution.guide', access: 'controlled-search', version: '9.9.9' }).reason, 'not_found');
});

test('revocation, expiry and effective dates fail closed', () => {
  const registry = new KnowledgeRegistry();
  registry.register(asset({ version: '1.0.0', effectiveFrom: 1000, expiresAt: 2000 }));
  const request = at => ({ principalId: 'org-a', assetId: 'pharma.dissolution.guide', access: 'controlled-search', at });
  assert.equal(registry.authorize(request(500)).reason, 'not_yet_effective');
  assert.equal(registry.authorize(request(1500)).allowed, true);
  assert.equal(registry.authorize(request(2000)).reason, 'expired');
  assert.equal(registry.revoke('pharma.dissolution.guide', '1.0.0'), true);
  assert.equal(registry.revoke('pharma.dissolution.guide', '1.0.0'), false);
  assert.equal(registry.authorize(request(1500)).reason, 'revoked');
});

test('invalid declarations fail closed', () => {
  const registry = new KnowledgeRegistry();
  assert.throws(() => registry.register(asset({ assetId: '' })), /invalid_asset_id/);
  assert.throws(() => registry.register(asset({ authorizedPrincipals: [] })), /invalid_authorized_principals/);
  assert.throws(() => registry.register(asset({ dataClassification: 'L9' })), /invalid_data_classification/);
  assert.throws(() => registry.register(asset({ allowedAccess: [] })), /invalid_allowed_access/);
  assert.throws(() => registry.register(asset({ allowedAccess: ['raw', 'raw'] })), /invalid_allowed_access/);
  assert.throws(() => registry.register(asset({ expiresAt: -1 })), /invalid_expiry/);
  registry.register(asset());
  assert.throws(() => registry.register(asset()), /duplicate_asset_version/);
});
