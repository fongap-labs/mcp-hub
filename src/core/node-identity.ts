import type { NodeDescriptor, NodeTrustRegistry } from './node-trust.ts';
import { NodeTrustError, type NodeKind } from './node-trust.ts';
import { b64u, encoder, unb64u } from '../util.ts';

/**
 * Remote node identity: a node proves possession of its Ed25519 key over a
 * single-use, expiring challenge. The Hub verifies the proof and only then
 * registers the node with the key fingerprint in the trust registry.
 */

export interface NodeChallenge { nonce: string; expiresAt: number }

export interface NodeIdentityProof {
  nodeId: string;
  publicKeyJwk: JsonWebKey;
  nonce: string;
  issuedAt: number;
  /** base64url Ed25519 signature over nodeIdentityPayload(). */
  signature: string;
}

export type NodeIdentityVerdict =
  | { ok: true; fingerprint: string }
  | { ok: false; reason: 'invalid_proof' | 'stale_proof' | 'unknown_or_expired_challenge' | 'invalid_signature' };

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const NONCE = /^[A-Za-z0-9_-]{16,128}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{32,256}$/;
const MAX_CLOCK_SKEW_MS = 120000;

/** Single-use challenges: consuming always removes the nonce. */
export class NodeChallengeStore {
  readonly #challenges = new Map<string, number>();
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor({ ttlMs = 60000, now = Date.now }: { ttlMs?: number; now?: () => number } = {}) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 600000) throw new TypeError('invalid_ttl');
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  issue(): NodeChallenge {
    const nonce = b64u(crypto.getRandomValues(new Uint8Array(24)));
    const expiresAt = this.#now() + this.#ttlMs;
    this.#challenges.set(nonce, expiresAt);
    for (const [stored, expiry] of this.#challenges) if (expiry <= this.#now()) this.#challenges.delete(stored);
    return { nonce, expiresAt };
  }

  consume(nonce: string): boolean {
    const expiresAt = this.#challenges.get(nonce);
    this.#challenges.delete(nonce);
    return expiresAt !== undefined && expiresAt > this.#now();
  }

  get size(): number { return this.#challenges.size; }
}

export function nodeIdentityPayload(proof: Pick<NodeIdentityProof, 'nodeId' | 'nonce' | 'issuedAt' | 'publicKeyJwk'>): string {
  return JSON.stringify({
    v: 1,
    nodeId: proof.nodeId,
    nonce: proof.nonce,
    issuedAt: proof.issuedAt,
    key: { kty: proof.publicKeyJwk?.kty, crv: proof.publicKeyJwk?.crv, x: proof.publicKeyJwk?.x },
  });
}

async function fingerprint(publicKeyJwk: JsonWebKey): Promise<string> {
  const raw = unb64u(publicKeyJwk.x!);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function wellFormed(proof: NodeIdentityProof): boolean {
  return Boolean(
    proof && typeof proof.nodeId === 'string' && NODE_ID.test(proof.nodeId) &&
    proof.publicKeyJwk && proof.publicKeyJwk.kty === 'OKP' && proof.publicKeyJwk.crv === 'Ed25519' &&
    typeof proof.publicKeyJwk.x === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(proof.publicKeyJwk.x) &&
    typeof proof.nonce === 'string' && NONCE.test(proof.nonce) &&
    Number.isSafeInteger(proof.issuedAt) && proof.issuedAt >= 0 &&
    typeof proof.signature === 'string' && SIGNATURE.test(proof.signature),
  );
}

export async function verifyNodeIdentity(
  proof: NodeIdentityProof,
  { challenges, now = Date.now }: { challenges: NodeChallengeStore; now?: () => number },
): Promise<NodeIdentityVerdict> {
  if (!wellFormed(proof)) return { ok: false, reason: 'invalid_proof' };
  if (Math.abs(now() - proof.issuedAt) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: 'stale_proof' };
  if (!challenges.consume(proof.nonce)) return { ok: false, reason: 'unknown_or_expired_challenge' };
  try {
    const key = await crypto.subtle.importKey('jwk',
      { kty: proof.publicKeyJwk.kty, crv: proof.publicKeyJwk.crv, x: proof.publicKeyJwk.x },
      { name: 'Ed25519' }, false, ['verify']);
    const valid = await crypto.subtle.verify('Ed25519', key, unb64u(proof.signature),
      encoder.encode(nodeIdentityPayload(proof)));
    if (!valid) return { ok: false, reason: 'invalid_signature' };
    return { ok: true, fingerprint: await fingerprint(proof.publicKeyJwk) };
  } catch {
    return { ok: false, reason: 'invalid_proof' };
  }
}

/** Verifies the proof and registers the node in one step; nothing is
 *  registered when verification fails. */
export async function registerVerifiedNode(
  registry: NodeTrustRegistry,
  proof: NodeIdentityProof,
  declaration: { kind: NodeKind; capabilities: readonly string[]; expiresAt?: number | null },
  options: { challenges: NodeChallengeStore; now?: () => number },
): Promise<NodeDescriptor> {
  const verdict = await verifyNodeIdentity(proof, options);
  if (!verdict.ok) throw new NodeTrustError('node_identity_' + verdict.reason);
  return registry.register({
    nodeId: proof.nodeId,
    kind: declaration.kind,
    publicKeyFingerprint: verdict.fingerprint,
    capabilities: declaration.capabilities,
    expiresAt: declaration.expiresAt,
  });
}
