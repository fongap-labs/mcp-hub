import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertCapabilityDeclaration, availabilityRank, classificationRank, executionAllowed, stricterClassification,
} from '../src/core/classification.ts';
import { DefaultPolicyEngine } from '../src/core/policy.ts';

const base = {
  capabilityId: 'pharma.similarity_factor',
  version: '1.0.0',
  provider: 'fongap-labs',
  capabilityType: 'professional-compute',
  description: 'Similarity factor calculation',
  inputSchema: { type: 'object', properties: {} },
  outputSchema: { type: 'object', properties: {} },
  requiredPermissions: ['mcp:read'],
  riskLevel: 'read',
  dataClassification: 'L2',
  availabilityClass: 'A1',
  executionLocations: ['cloudflare'],
  timeoutPolicy: { timeoutMs: 30000 },
  outputPolicy: { maxPrecision: 4 },
  fallbackPolicy: { mode: 'none' },
};

test('valid capability declarations state both independent axes', () => {
  assert.doesNotThrow(() => assertCapabilityDeclaration(base));
  assert.doesNotThrow(() => assertCapabilityDeclaration({
    ...base, dataClassification: 'L4', availabilityClass: 'A4',
    executionLocations: ['local-device'], fallbackPolicy: { mode: 'none' },
  }));
});

test('confidentiality and availability cannot be conflated', () => {
  assert.throws(() => assertCapabilityDeclaration({ ...base, dataClassification: 'L4' }), /strict_classification_requires_local_execution/);
  assert.throws(() => assertCapabilityDeclaration({ ...base, dataClassification: 'L3' }), /confidential_classification_forbids_cloud_execution/);
  assert.throws(() => assertCapabilityDeclaration({ ...base, availabilityClass: 'A1', executionLocations: ['private-node'] }), /cloud_independent_requires_cloud_execution/);
  assert.throws(() => assertCapabilityDeclaration({ ...base, availabilityClass: 'A3' }), /private_availability_forbids_cloud_execution/);
  assert.throws(() => assertCapabilityDeclaration({ ...base, availabilityClass: 'A2' }), /high_availability_requires_equivalent_fallback/);
  assert.throws(() => assertCapabilityDeclaration({
    ...base, availabilityClass: 'A4', executionLocations: ['local-device'],
    fallbackPolicy: { mode: 'equivalent', equivalentCapabilities: ['other.node'] },
  }), /device_specific_cannot_claim_equivalent_fallback/);
});

test('stricter classification always wins', () => {
  assert.equal(stricterClassification('L1', 'L4'), 'L4');
  assert.equal(stricterClassification('L3', 'L2'), 'L3');
  assert.equal(stricterClassification('L2', 'L2'), 'L2');
  assert.ok(classificationRank('L4') > classificationRank('L1'));
  assert.ok(availabilityRank('A1') < availabilityRank('A4'));
});

test('execution location follows the confidentiality level', () => {
  for (const location of ['cloudflare', 'private-node', 'local-device']) {
    assert.equal(executionAllowed('L4', location), location === 'local-device');
    assert.equal(executionAllowed('L3', location), location !== 'cloudflare');
    assert.equal(executionAllowed('L1', location), true);
  }
});

test('policy denies downgrades and disallowed execution locations', async () => {
  const policy = new DefaultPolicyEngine();
  const identity = {
    clientId: 'c', tenantId: 'default', scopes: ['mcp:read'], allowedResources: ['default'],
    allowedTools: [], allowedOwners: [], authVersion: 1,
  };
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', dataClassification: 'L4', executionLocation: 'cloudflare' })).reason, 'execution_location_not_allowed');
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', dataClassification: 'L4', executionLocation: 'local-device' })).allowed, true);
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', dataClassification: 'L3', capabilityClassification: 'L2' })).reason, 'data_classification_exceeds_capability');
  assert.equal((await policy.evaluate({ identity, resourceId: 'default', dataClassification: 'L2', capabilityClassification: 'L3' })).allowed, true);
});
