import { b64u, encoder, unb64u } from '../util.ts';

/**
 * Offline license verification: a signed claims document checked locally with
 * an Ed25519 public key. No network access is involved, so an air-gapped
 * deployment can prove its entitlements without contacting any server.
 */

export interface LicenseClaims {
  licenseId: string;
  subject: string;
  features: readonly string[];
  issuedAt: number;
  expiresAt: number;
  maxNodes?: number;
}

export interface SignedLicense {
  claims: LicenseClaims;
  /** base64url Ed25519 signature over canonicalLicense(claims). */
  signature: string;
}

export type LicenseReason = 'invalid' | 'expired' | 'not_yet_valid' | 'missing_feature';

export type LicenseVerdict =
  | { valid: true; claims: LicenseClaims }
  | { valid: false; reason: LicenseReason };

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const FEATURE = /^[a-z][a-z0-9._-]{0,63}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{32,256}$/;

function wellFormed(claims: LicenseClaims): boolean {
  return Boolean(claims) &&
    typeof claims.licenseId === 'string' && IDENTIFIER.test(claims.licenseId) &&
    typeof claims.subject === 'string' && IDENTIFIER.test(claims.subject) &&
    Array.isArray(claims.features) && claims.features.length > 0 && claims.features.length <= 100 &&
    claims.features.every(feature => typeof feature === 'string' && FEATURE.test(feature)) &&
    new Set(claims.features).size === claims.features.length &&
    Number.isSafeInteger(claims.issuedAt) && claims.issuedAt >= 0 &&
    Number.isSafeInteger(claims.expiresAt) && claims.expiresAt > claims.issuedAt &&
    (claims.maxNodes === undefined || (Number.isSafeInteger(claims.maxNodes) && claims.maxNodes > 0));
}

/** Fixed field order and sorted features: the signature covers one stable form. */
export function canonicalLicense(claims: LicenseClaims): string {
  return JSON.stringify({
    licenseId: claims.licenseId,
    subject: claims.subject,
    features: [...claims.features].sort(),
    issuedAt: claims.issuedAt,
    expiresAt: claims.expiresAt,
    maxNodes: claims.maxNodes ?? null,
  });
}

async function importVerifyKey(publicKeyJwk: JsonWebKey): Promise<CryptoKey> {
  if (!publicKeyJwk || publicKeyJwk.kty !== 'OKP' || publicKeyJwk.crv !== 'Ed25519' ||
      typeof publicKeyJwk.x !== 'string') throw new TypeError('invalid_license_key');
  return crypto.subtle.importKey('jwk',
    { kty: 'OKP', crv: 'Ed25519', x: publicKeyJwk.x }, { name: 'Ed25519' }, false, ['verify']);
}

/** Issuer-side helper (also used by tests): signs canonical claims. */
export async function signLicense(claims: LicenseClaims, privateKeyJwk: JsonWebKey): Promise<SignedLicense> {
  if (!wellFormed(claims)) throw new TypeError('invalid_license_claims');
  const key = await crypto.subtle.importKey('jwk', privateKeyJwk, { name: 'Ed25519' }, false, ['sign']);
  const signature = await crypto.subtle.sign('Ed25519', key, encoder.encode(canonicalLicense(claims)));
  return { claims: { ...claims, features: [...claims.features] }, signature: b64u(new Uint8Array(signature)) };
}

export async function verifyLicense(
  signed: SignedLicense,
  publicKeyJwk: JsonWebKey,
  { now = Date.now, requiredFeature }: { now?: () => number; requiredFeature?: string } = {},
): Promise<LicenseVerdict> {
  if (!signed || !wellFormed(signed.claims) || typeof signed.signature !== 'string' ||
      !SIGNATURE.test(signed.signature)) return { valid: false, reason: 'invalid' };
  try {
    const key = await importVerifyKey(publicKeyJwk);
    const valid = await crypto.subtle.verify('Ed25519', key, unb64u(signed.signature),
      encoder.encode(canonicalLicense(signed.claims)));
    if (!valid) return { valid: false, reason: 'invalid' };
  } catch {
    return { valid: false, reason: 'invalid' };
  }
  const at = now();
  if (signed.claims.expiresAt <= at) return { valid: false, reason: 'expired' };
  if (signed.claims.issuedAt > at) return { valid: false, reason: 'not_yet_valid' };
  if (requiredFeature !== undefined && !signed.claims.features.includes(requiredFeature)) {
    return { valid: false, reason: 'missing_feature' };
  }
  return { valid: true, claims: signed.claims };
}
