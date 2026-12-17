import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalLicense, signLicense, verifyLicense } from '../src/core/license.ts';

const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);

const claims = (overrides = {}) => ({
  licenseId: 'lic_2026_01', subject: 'org-fongap', features: ['stats.compute', 'knowledge.search'],
  issuedAt: 1000, expiresAt: 2000, ...overrides,
});

test('a signed license verifies offline', async () => {
  const signed = await signLicense(claims(), privateKeyJwk);
  const verdict = await verifyLicense(signed, publicKeyJwk, { now: () => 1500, requiredFeature: 'stats.compute' });
  assert.equal(verdict.valid, true);
  assert.deepEqual(verdict.claims.features, ['stats.compute', 'knowledge.search']);
});

test('expiry, future issuance and missing features are distinguished', async () => {
  const signed = await signLicense(claims(), privateKeyJwk);
  assert.deepEqual(await verifyLicense(signed, publicKeyJwk, { now: () => 2000 }), { valid: false, reason: 'expired' });
  assert.deepEqual(await verifyLicense(signed, publicKeyJwk, { now: () => 500 }), { valid: false, reason: 'not_yet_valid' });
  assert.deepEqual(await verifyLicense(signed, publicKeyJwk, { now: () => 1500, requiredFeature: 'admin.export' }),
    { valid: false, reason: 'missing_feature' });
});

test('tampering and key mismatch are rejected', async () => {
  const signed = await signLicense(claims(), privateKeyJwk);
  assert.deepEqual(await verifyLicense({ ...signed, claims: { ...signed.claims, features: ['stats.compute'] } }, publicKeyJwk, { now: () => 1500 }),
    { valid: false, reason: 'invalid' });
  const other = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const otherPublic = await crypto.subtle.exportKey('jwk', other.publicKey);
  assert.deepEqual(await verifyLicense(signed, otherPublic, { now: () => 1500 }), { valid: false, reason: 'invalid' });
  assert.deepEqual(await verifyLicense({ ...signed, signature: 'x'.repeat(64) }, publicKeyJwk, { now: () => 1500 }),
    { valid: false, reason: 'invalid' });
  assert.deepEqual(await verifyLicense(signed, {}, { now: () => 1500 }), { valid: false, reason: 'invalid' });
});

test('the canonical form is stable and invalid claims are rejected', async () => {
  assert.equal(canonicalLicense(claims()), canonicalLicense(claims({ features: ['knowledge.search', 'stats.compute'] })));
  await assert.rejects(signLicense(claims({ features: [] }), privateKeyJwk), /invalid_license_claims/);
  await assert.rejects(signLicense(claims({ expiresAt: 500 }), privateKeyJwk), /invalid_license_claims/);
});
