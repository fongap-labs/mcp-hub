import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NodeChallengeStore, nodeIdentityPayload, registerVerifiedNode, verifyNodeIdentity,
} from '../src/core/node-identity.ts';
import { NodeTrustRegistry } from '../src/core/node-trust.ts';

const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);

async function signedProof({ now = 1000, nodeId = 'homeserver-1' } = {}) {
  const challenges = new NodeChallengeStore({ now: () => now });
  const challenge = challenges.issue();
  const base = { nodeId, nonce: challenge.nonce, issuedAt: now, publicKeyJwk };
  const signature = Buffer.from(await crypto.subtle.sign('Ed25519', keyPair.privateKey,
    new TextEncoder().encode(nodeIdentityPayload(base)))).toString('base64url');
  return { challenges, now, proof: { ...base, signature } };
}

test('a valid challenge-response authenticates the node key', async () => {
  const { challenges, now, proof } = await signedProof();
  const verdict = await verifyNodeIdentity(proof, { challenges, now: () => now });
  assert.equal(verdict.ok, true);
  assert.match(verdict.fingerprint, /^[a-f0-9]{64}$/);
});

test('challenges are single-use and proofs are bounded in time', async () => {
  const { challenges, now, proof } = await signedProof();
  assert.equal((await verifyNodeIdentity(proof, { challenges, now: () => now })).ok, true);
  assert.deepEqual(await verifyNodeIdentity(proof, { challenges, now: () => now }),
    { ok: false, reason: 'unknown_or_expired_challenge' }, 'Replay is rejected');
  const fresh = await signedProof();
  assert.deepEqual(await verifyNodeIdentity(fresh.proof, { challenges: fresh.challenges, now: () => fresh.now + 10 * 60000 }),
    { ok: false, reason: 'stale_proof' });
});

test('tampering with the signed payload invalidates the proof', async () => {
  const { challenges, now, proof } = await signedProof();
  const tampered = { ...proof, nodeId: 'other-node' };
  assert.deepEqual(await verifyNodeIdentity(tampered, { challenges, now: () => now }),
    { ok: false, reason: 'invalid_signature' });
  assert.deepEqual(await verifyNodeIdentity({ ...proof, publicKeyJwk: {} }, { challenges, now: () => now }),
    { ok: false, reason: 'invalid_proof' });
});

test('verified nodes are registered with their key fingerprint', async () => {
  const registry = new NodeTrustRegistry({ now: () => 1000 });
  const { challenges, now, proof } = await signedProof();
  const node = await registerVerifiedNode(registry, proof,
    { kind: 'homeserver', capabilities: ['stats.compute'] }, { challenges, now: () => now });
  assert.equal(node.nodeId, 'homeserver-1');
  assert.equal(node.state, 'trusted');
  assert.match(node.publicKeyFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(registry.authorize('homeserver-1', 'stats.compute').allowed, true);
  await assert.rejects(registerVerifiedNode(registry, proof,
    { kind: 'homeserver', capabilities: ['stats.compute'] }, { challenges, now: () => now }),
    /node_identity_unknown_or_expired_challenge/, 'A consumed challenge cannot register again');
});
