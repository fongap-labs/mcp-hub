import {
  type DataClassification, isDataClassification,
} from './classification.ts';

/**
 * Private knowledge assets: internal documents, industry knowledge, methods,
 * rules and templates. An asset declares provenance, ownership, authorization,
 * validity, confidentiality and the access modes it permits. Authorization is
 * default-deny; raw content export is never implied and must be granted
 * explicitly.
 */

export type KnowledgeKind = 'document' | 'dataset' | 'method' | 'rule' | 'template' | 'case';

export const KNOWLEDGE_ACCESS_MODES = [
  'raw', 'controlled-search', 'redacted-summary', 'structured-result', 'private-inference', 'rule-execution',
] as const;

export type KnowledgeAccess = (typeof KNOWLEDGE_ACCESS_MODES)[number];

export interface KnowledgeAsset {
  assetId: string;
  version: string;
  kind: KnowledgeKind;
  owner: string;
  source: string;
  authorizedPrincipals: readonly string[];
  applicableTo?: readonly string[];
  effectiveFrom?: number;
  expiresAt: number | null;
  dataClassification: DataClassification;
  allowedAccess: readonly KnowledgeAccess[];
  state: 'active' | 'revoked';
}

export type KnowledgeDenial =
  | 'not_found' | 'not_authorized' | 'revoked' | 'expired' | 'not_yet_effective'
  | 'access_not_allowed' | 'version_mismatch';

export interface KnowledgeRequest {
  principalId: string;
  assetId: string;
  access: KnowledgeAccess;
  version?: string;
  at?: number;
}

export interface KnowledgeDecision {
  allowed: boolean;
  reason?: KnowledgeDenial;
  asset?: KnowledgeAsset;
}

export class KnowledgeRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeRegistryError';
  }
}

const KINDS: readonly KnowledgeKind[] = ['document', 'dataset', 'method', 'rule', 'template', 'case'];
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new KnowledgeRegistryError('invalid_' + label);
  return value;
}

export class KnowledgeRegistry {
  readonly #assets = new Map<string, KnowledgeAsset>();

  #key(assetId: string, version: string): string { return assetId + '@' + version; }

  register(input: {
    assetId: string; version: string; kind: KnowledgeKind; owner: string; source: string;
    authorizedPrincipals: readonly string[]; applicableTo?: readonly string[];
    effectiveFrom?: number; expiresAt?: number | null;
    dataClassification: DataClassification; allowedAccess: readonly KnowledgeAccess[];
  }): KnowledgeAsset {
    const assetId = identifier(input?.assetId, 'asset_id');
    const version = identifier(input?.version, 'version');
    identifier(input?.owner, 'owner');
    if (!KINDS.includes(input.kind)) throw new KnowledgeRegistryError('invalid_kind');
    if (typeof input.source !== 'string' || !input.source.trim()) throw new KnowledgeRegistryError('invalid_source');
    if (!Array.isArray(input.authorizedPrincipals) || input.authorizedPrincipals.length === 0 ||
        !input.authorizedPrincipals.every(principal => typeof principal === 'string' && principal)) {
      throw new KnowledgeRegistryError('invalid_authorized_principals');
    }
    if (!isDataClassification(input.dataClassification)) throw new KnowledgeRegistryError('invalid_data_classification');
    const access = input.allowedAccess;
    if (!Array.isArray(access) || access.length === 0 ||
        !access.every(mode => (KNOWLEDGE_ACCESS_MODES as readonly string[]).includes(mode)) ||
        new Set(access).size !== access.length) {
      throw new KnowledgeRegistryError('invalid_allowed_access');
    }
    if (input.expiresAt !== undefined && input.expiresAt !== null &&
        (!Number.isSafeInteger(input.expiresAt) || input.expiresAt < 0)) {
      throw new KnowledgeRegistryError('invalid_expiry');
    }
    if (input.effectiveFrom !== undefined && (!Number.isSafeInteger(input.effectiveFrom) || input.effectiveFrom < 0)) {
      throw new KnowledgeRegistryError('invalid_effective_from');
    }
    const key = this.#key(assetId, version);
    if (this.#assets.has(key)) throw new KnowledgeRegistryError('duplicate_asset_version');
    const asset: KnowledgeAsset = Object.freeze({
      assetId, version, kind: input.kind, owner: input.owner, source: input.source,
      authorizedPrincipals: Object.freeze([...input.authorizedPrincipals]),
      ...(input.applicableTo === undefined ? {} : { applicableTo: Object.freeze([...input.applicableTo]) }),
      ...(input.effectiveFrom === undefined ? {} : { effectiveFrom: input.effectiveFrom }),
      expiresAt: input.expiresAt ?? null,
      dataClassification: input.dataClassification,
      allowedAccess: Object.freeze([...access]),
      state: 'active',
    });
    this.#assets.set(key, asset);
    return asset;
  }

  get(assetId: string, version: string): KnowledgeAsset | undefined { return this.#assets.get(this.#key(assetId, version)); }

  list(filter: { assetId?: string; state?: 'active' | 'revoked' } = {}): KnowledgeAsset[] {
    return [...this.#assets.values()]
      .filter(asset => (filter.assetId === undefined || asset.assetId === filter.assetId) &&
        (filter.state === undefined || asset.state === filter.state))
      .sort((a, b) => a.assetId.localeCompare(b.assetId) || a.version.localeCompare(b.version));
  }

  /** Exact version when requested, otherwise active versions from newest
   *  registration, then revoked ones so denial reasons stay accurate.
   *  Registration order is the deterministic authority; no semantic version
   *  comparison is implied. */
  #candidates(assetId: string, version?: string): KnowledgeAsset[] {
    if (version !== undefined) {
      const exact = this.get(assetId, version);
      return exact ? [exact] : [];
    }
    const matching = [...this.#assets.values()].filter(asset => asset.assetId === assetId);
    const active = matching.filter(asset => asset.state === 'active').reverse();
    const revoked = matching.filter(asset => asset.state === 'revoked').reverse();
    return [...active, ...revoked];
  }

  authorize(request: KnowledgeRequest, now = Date.now): KnowledgeDecision {
    if (!request || typeof request.principalId !== 'string' || !request.principalId ||
        typeof request.assetId !== 'string' || !request.assetId ||
        !(KNOWLEDGE_ACCESS_MODES as readonly string[]).includes(request.access)) {
      return { allowed: false, reason: 'not_found' };
    }
    const at = request.at ?? now();
    const candidates = this.#candidates(request.assetId, request.version);
    if (candidates.length === 0) return { allowed: false, reason: 'not_found' };
    let best: KnowledgeDenial | undefined;
    const priority: KnowledgeDenial[] = ['revoked', 'expired', 'not_yet_effective', 'not_authorized', 'access_not_allowed'];
    for (const asset of candidates) {
      if (asset.state === 'revoked') { best = best ?? 'revoked'; continue; }
      if (asset.expiresAt !== null && at >= asset.expiresAt) { best = best ?? 'expired'; continue; }
      if (asset.effectiveFrom !== undefined && at < asset.effectiveFrom) { best = best ?? 'not_yet_effective'; continue; }
      if (!asset.authorizedPrincipals.includes(request.principalId)) { best = best ?? 'not_authorized'; continue; }
      if (!asset.allowedAccess.includes(request.access)) { best = best ?? 'access_not_allowed'; continue; }
      return { allowed: true, asset };
    }
    if (best) return { allowed: false, reason: best };
    return { allowed: false, reason: request.version === undefined ? 'version_mismatch' : 'not_found' };
  }

  revoke(assetId: string, version: string): boolean {
    const key = this.#key(assetId, version);
    const asset = this.#assets.get(key);
    if (!asset || asset.state === 'revoked') return false;
    this.#assets.set(key, Object.freeze({ ...asset, state: 'revoked' }));
    return true;
  }
}
