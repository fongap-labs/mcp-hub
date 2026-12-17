import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeClientAccounts } from '../src/core/oauth-accounts.ts';

const now = 1000;
const grants = [
  { grant_id: 'g1', client_id: 'client-a', revoked_at: null, absolute_expires_at: 5000 },
  { grant_id: 'g2', client_id: 'client-a', revoked_at: 900, absolute_expires_at: 5000 },
  { grant_id: 'g3', client_id: 'client-b', revoked_at: null, absolute_expires_at: 500 },
];
const access = [
  { client_id: 'client-a', expires_at: 2000 },
  { client_id: 'client-a', expires_at: 500 },
  { client_id: 'client-b', expires_at: 1500 },
];
const refresh = [
  { client_id: 'client-a', grant_id: 'g1', expires_at: 4000, used_at: null },
  { client_id: 'client-a', grant_id: 'g2', expires_at: 4000, used_at: null },
  { client_id: 'client-a', grant_id: 'g1', expires_at: 4000, used_at: 950 },
  { client_id: 'client-b', grant_id: 'g3', expires_at: 4000, used_at: null },
];

test('only live state is counted and replay windows are flagged', () => {
  const [a, b] = summarizeClientAccounts(['client-b', 'client-a'], access, refresh, grants, now);
  assert.equal(a.clientId, 'client-a', 'Results are sorted by client id');
  assert.equal(a.activeAccessTokens, 1, 'Expired access tokens are excluded');
  assert.equal(a.activeGrants, 1, 'Revoked grants are excluded');
  assert.equal(a.activeRefreshTokens, 1, 'Refresh tokens of revoked grants are excluded');
  assert.equal(a.nextExpiry, 2000);
  assert.equal(a.replayRisk, true, 'A used refresh token in a live grant is a replay window');

  assert.equal(b.clientId, 'client-b');
  assert.equal(b.activeGrants, 0, 'A grant past its absolute expiry is excluded');
  assert.equal(b.activeRefreshTokens, 0);
  assert.equal(b.nextExpiry, 1500, 'The access token expiry remains');
  assert.equal(b.replayRisk, false);
});

test('clients without tokens still appear with zero state', () => {
  const [summary] = summarizeClientAccounts(['client-c'], [], [], [], now);
  assert.deepEqual(summary, {
    clientId: 'client-c', activeAccessTokens: 0, activeRefreshTokens: 0,
    activeGrants: 0, nextExpiry: null, replayRisk: false,
  });
});

test('invalid inputs fail closed', () => {
  assert.throws(() => summarizeClientAccounts(['bad id'], [], [], [], now), /invalid_client_ids/);
  assert.throws(() => summarizeClientAccounts(['client-a'], [], [], [], Number.NaN), /invalid_now/);
  assert.throws(() => summarizeClientAccounts(['client-a'], [{ client_id: 'client-a', expires_at: 'soon' }], [], [], now),
    /invalid_expires_at/);
});
