import test from 'node:test';
import assert from 'node:assert/strict';
import { EntitlementEngine } from '../src/core/entitlements.ts';

test('grants expose a remaining quota', () => {
  const engine = new EntitlementEngine();
  const grant = engine.grant({ principalId: 'org-a', skillId: 'stats.describe', quota: 10 });
  assert.equal(grant.entitlementId, 'ent_1');
  assert.deepEqual(engine.check('org-a', 'stats.describe'), { allowed: true, remaining: 10, entitlementId: 'ent_1' });
  assert.equal(engine.check('org-b', 'stats.describe').reason, 'not_granted');
  assert.equal(engine.check('org-a', 'other.skill').reason, 'not_granted');
});

test('reservations are atomic and settlements idempotent', () => {
  const engine = new EntitlementEngine();
  engine.grant({ principalId: 'org-a', skillId: 'stats.describe', quota: 10 });
  const first = engine.reserve('org-a', 'stats.describe', 6);
  assert.equal(first.ok, true);
  const second = engine.reserve('org-a', 'stats.describe', 6);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'insufficient_quota');
  assert.equal(engine.get('ent_1').reserved, 6);
  assert.deepEqual(engine.commit(first.reservation.reservationId), { ok: true, consumed: 6 });
  assert.deepEqual(engine.commit(first.reservation.reservationId), { ok: true, consumed: 6 }, 'Replay never double-charges');
  assert.equal(engine.get('ent_1').consumed, 6);
  const third = engine.reserve('org-a', 'stats.describe', 4);
  assert.equal(third.ok, true);
  assert.deepEqual(engine.release(third.reservation.reservationId), { ok: true, consumed: 6 });
  assert.equal(engine.get('ent_1').reserved, 0);
});

test('revocation, expiry and version pins fail closed', () => {
  let now = 1000;
  const engine = new EntitlementEngine({ now: () => now });
  engine.grant({ principalId: 'org-a', skillId: 'stats.describe', version: '1.0.0', quota: 5, expiresAt: 2000 });
  assert.equal(engine.check('org-a', 'stats.describe', { version: '1.0.0' }).allowed, true);
  assert.equal(engine.check('org-a', 'stats.describe', { version: '2.0.0' }).reason, 'version_mismatch');
  assert.equal(engine.check('org-a', 'stats.describe').reason, 'version_mismatch', 'A pinned grant requires an explicit matching version');
  now = 2000;
  assert.equal(engine.check('org-a', 'stats.describe', { version: '1.0.0' }).reason, 'expired');
  assert.equal(engine.revoke('ent_1'), true);
  assert.equal(engine.revoke('ent_1'), false);
  now = 0;
  assert.equal(engine.check('org-a', 'stats.describe', { version: '1.0.0' }).reason, 'revoked', 'Revocation outranks expiry');
});

test('several grants are tried in registration order', () => {
  const engine = new EntitlementEngine();
  engine.grant({ entitlementId: 'small', principalId: 'org-a', skillId: 'stats.describe', quota: 1 });
  engine.grant({ entitlementId: 'large', principalId: 'org-a', skillId: 'stats.describe', quota: 100 });
  const first = engine.reserve('org-a', 'stats.describe', 1);
  assert.equal(first.reservation.entitlementId, 'small');
  const second = engine.reserve('org-a', 'stats.describe', 5);
  assert.equal(second.reservation.entitlementId, 'large');
});

test('metering sums across reservations and never un-commits', () => {
  const engine = new EntitlementEngine();
  engine.grant({ principalId: 'org-a', skillId: 'stats.describe', quota: 10 });
  const first = engine.reserve('org-a', 'stats.describe', 3);
  const second = engine.reserve('org-a', 'stats.describe', 4);
  assert.equal(engine.commit(first.reservation.reservationId).consumed, 3);
  assert.equal(engine.commit(second.reservation.reservationId).consumed, 7);
  assert.equal(engine.release(first.reservation.reservationId).ok, false, 'Committed work cannot be released');
  assert.deepEqual(engine.check('org-a', 'stats.describe'), { allowed: true, remaining: 3, entitlementId: 'ent_1' });
});

test('expiry never loses already-reserved work', () => {
  let now = 0;
  const engine = new EntitlementEngine({ now: () => now });
  engine.grant({ principalId: 'org-a', skillId: 'stats.describe', quota: 5, expiresAt: 1000 });
  const reservation = engine.reserve('org-a', 'stats.describe', 2);
  assert.equal(reservation.ok, true);
  now = 1000;
  assert.equal(engine.check('org-a', 'stats.describe').reason, 'expired');
  assert.equal(engine.commit(reservation.reservation.reservationId).consumed, 2,
    'A reservation made before expiry is still metered');
});

test('revocation is scoped to one grant', () => {
  const engine = new EntitlementEngine();
  engine.grant({ entitlementId: 'a', principalId: 'org-a', skillId: 'stats.describe', quota: 5 });
  engine.grant({ entitlementId: 'b', principalId: 'org-b', skillId: 'stats.describe', quota: 5 });
  engine.revoke('a');
  assert.equal(engine.check('org-a', 'stats.describe').reason, 'revoked');
  assert.equal(engine.check('org-b', 'stats.describe').allowed, true);
});

test('invalid inputs fail closed', () => {
  const engine = new EntitlementEngine();
  assert.throws(() => engine.grant({ principalId: '', skillId: 's', quota: 1 }), /invalid_principal/);
  assert.throws(() => engine.grant({ principalId: 'p', skillId: 's', quota: 0 }), /invalid_quota/);
  assert.throws(() => engine.grant({ principalId: 'p', skillId: 's', quota: 1, expiresAt: -1 }), /invalid_expiry/);
  assert.deepEqual(engine.reserve('p', 's', 0), { ok: false, reason: 'invalid_units' });
  assert.deepEqual(engine.commit('missing'), { ok: false, reason: 'unknown_reservation' });
});

test('persisted grants rehydrate without creating quota', () => {
  const engine = new EntitlementEngine();
  const stored = { entitlementId: 'ent_stored', principalId: 'org-a', skillId: 'stats.describe', version: null, quota: 10, consumed: 3, reserved: 2, expiresAt: null, state: 'active' };
  assert.deepEqual(engine.restore(stored), stored);
  assert.deepEqual(engine.check('org-a', 'stats.describe'), { allowed: true, remaining: 5, entitlementId: 'ent_stored' });
  assert.deepEqual(engine.list(), [stored]);
  assert.throws(() => engine.restore(stored), /duplicate_entitlement/);
  assert.throws(() => engine.restore({ ...stored, entitlementId: 'ent_bad', consumed: 9, reserved: 2 }), /invalid_counters/);
  assert.throws(() => engine.restore({ ...stored, entitlementId: 'ent_bad', quota: 0 }), /invalid_quota/);
  assert.throws(() => engine.restore({ ...stored, entitlementId: 'ent_bad', state: 'unknown' }), /invalid_state/);
  assert.equal(engine.get('ent_stored').consumed, 3, 'Rehydration never mints or consumes units');
});
