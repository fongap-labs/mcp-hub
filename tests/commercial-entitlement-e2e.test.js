import test from 'node:test';
import assert from 'node:assert/strict';
import { SkillRegistry } from '../src/core/skill-registry.ts';
import { EntitlementEngine } from '../src/core/entitlements.ts';

const declaration = (overrides = {}) => ({
  skillId: 'pharma.similarity_factor', version: '1.2.0', provider: 'fongap-labs',
  capabilityType: 'professional-compute', description: 'Similarity factor f2',
  dataClassification: 'L2', availabilityClass: 'A1', executionLocations: ['cloudflare'],
  ...overrides,
});

test('an authorized commercial flow: register, grant, meter, revoke', async () => {
  const skills = new SkillRegistry({ now: () => 1000 });
  const skill = skills.register(declaration());
  assert.equal(skills.resolve('pharma.similarity_factor').version, '1.2.0');

  const entitlements = new EntitlementEngine({ now: () => 1000 });
  const grant = entitlements.grant({ principalId: 'org-a', skillId: skill.skillId, version: '1.2.0', quota: 2, expiresAt: 5000 });
  assert.deepEqual(entitlements.check('org-a', 'pharma.similarity_factor', { version: '1.2.0' }),
    { allowed: true, remaining: 2, entitlementId: grant.entitlementId });

  for (let call = 0; call < 2; call += 1) {
    const reserved = entitlements.reserve('org-a', 'pharma.similarity_factor', 1, { version: '1.2.0' });
    assert.equal(reserved.ok, true);
    assert.equal(entitlements.commit(reserved.reservation.reservationId).ok, true);
  }
  const exhausted = entitlements.reserve('org-a', 'pharma.similarity_factor', 1, { version: '1.2.0' });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.reason, 'insufficient_quota');

  // A newer skill version is not covered by a grant pinned to the old one.
  skills.register(declaration({ version: '2.0.0' }));
  assert.equal(skills.resolve('pharma.similarity_factor').version, '2.0.0');
  assert.equal(entitlements.check('org-a', 'pharma.similarity_factor', { version: '2.0.0' }).reason, 'version_mismatch');

  // Revocation outranks any remaining quota.
  assert.equal(entitlements.revoke(grant.entitlementId), true);
  assert.equal(entitlements.check('org-a', 'pharma.similarity_factor', { version: '1.2.0' }).reason, 'revoked');
});

test('expiry closes the flow without losing metered work', () => {
  let now = 1000;
  const skills = new SkillRegistry({ now: () => now });
  skills.register(declaration());
  const entitlements = new EntitlementEngine({ now: () => now });
  entitlements.grant({ principalId: 'org-b', skillId: 'pharma.similarity_factor', quota: 5, expiresAt: 2000 });
  const reserved = entitlements.reserve('org-b', 'pharma.similarity_factor', 2);
  assert.equal(reserved.ok, true);
  now = 2000;
  assert.equal(skills.resolve('pharma.similarity_factor')?.state, 'enabled');
  assert.equal(entitlements.check('org-b', 'pharma.similarity_factor').reason, 'expired');
  assert.equal(entitlements.commit(reserved.reservation.reservationId).consumed, 2, 'Work reserved before expiry is still metered');
});
