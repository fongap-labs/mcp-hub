/**
 * Intellectual-property boundary for private capabilities.
 *
 * A capability declares, per asset kind, what a caller may ever learn. The
 * default is deny: an asset kind that is not declared is never disclosed.
 * Hiding a prompt is not protection by itself, so 'never' is the expected
 * level for source code, prompts, internal rules and model assets; private
 * execution must happen behind a trusted boundary.
 */

export const IP_ASSET_KINDS = [
  'source-code', 'prompt', 'internal-rule', 'knowledge', 'model-weights', 'training-data', 'configuration',
] as const;

export type IpAssetKind = (typeof IP_ASSET_KINDS)[number];

export const DISCLOSURE_LEVELS = ['never', 'owner-only', 'summary', 'interface'] as const;

export type DisclosureLevel = (typeof DISCLOSURE_LEVELS)[number];

export interface IpDisclosurePolicy {
  asset: IpAssetKind;
  level: DisclosureLevel;
}

export interface CapabilityDisclosure {
  capabilityId: string;
  version: string;
  policies: readonly IpDisclosurePolicy[];
}

export interface Requester {
  principalId: string;
  /** Principal that owns the capability implementation. */
  owner: string;
}

export type DisclosureDenial = 'not_declared' | 'never' | 'owner_only' | 'invalid_request';

export interface DisclosureDecision {
  allowed: boolean;
  reason?: DisclosureDenial;
}

export class IpBoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IpBoundaryError';
  }
}

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)) throw new IpBoundaryError('invalid_' + label);
  return value;
}

export function validateDisclosure(disclosure: CapabilityDisclosure): void {
  identifier(disclosure?.capabilityId, 'capability_id');
  identifier(disclosure?.version, 'version');
  if (!Array.isArray(disclosure.policies)) throw new IpBoundaryError('invalid_policies');
  const seen = new Set<string>();
  for (const policy of disclosure.policies) {
    if (!policy || !(IP_ASSET_KINDS as readonly string[]).includes(policy.asset)) throw new IpBoundaryError('invalid_asset');
    if (!(DISCLOSURE_LEVELS as readonly string[]).includes(policy.level)) throw new IpBoundaryError('invalid_level');
    if (seen.has(policy.asset)) throw new IpBoundaryError('duplicate_asset');
    seen.add(policy.asset);
  }
}

/**
 * Decides whether a requester may receive the named asset. 'summary' and
 * 'interface' return bounded metadata only; they never carry the asset itself.
 */
export function decideDisclosure(disclosure: CapabilityDisclosure, asset: IpAssetKind, requester: Requester): DisclosureDecision {
  if (!requester || typeof requester.principalId !== 'string' || !requester.principalId ||
      typeof requester.owner !== 'string' || !requester.owner) {
    return { allowed: false, reason: 'invalid_request' };
  }
  const policy = disclosure?.policies?.find(candidate => candidate.asset === asset);
  if (!policy) return { allowed: false, reason: 'not_declared' };
  if (policy.level === 'never') return { allowed: false, reason: 'never' };
  if (policy.level === 'owner-only') {
    return requester.principalId === requester.owner ? { allowed: true } : { allowed: false, reason: 'owner_only' };
  }
  return { allowed: true };
}
