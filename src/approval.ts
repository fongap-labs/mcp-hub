import { sha } from './util.ts';

/** Bump when the approval eligibility rules change: stored approvals from an
 *  older policy version are not executable. */
export const APPROVAL_POLICY_VERSION = 1;
export const GITHUB_CREATE_ISSUE_TOOL = 'github:github_create_issue';

/** A durable approval is bound to the exact tool and arguments it was granted
 *  for; any change to either invalidates it. */
export interface ApprovalBinding {
  toolId: string;
  arguments: Record<string, unknown>;
}

export interface GithubIssueApprovalBinding {
  owner: string;
  repo: string;
  title: string;
  body: string;
}

/** Legacy canonical form (v1): fixed field order, kept byte-identical so
 *  GitHub approvals stored before the generic contract stay verifiable. */
function legacyCanonical(value: GithubIssueApprovalBinding): string {
  return JSON.stringify({
    toolId: GITHUB_CREATE_ISSUE_TOOL,
    owner: value.owner.toLowerCase(),
    repo: value.repo,
    title: value.title,
    body: value.body,
  });
}

export async function approvalArgumentsDigest(value: GithubIssueApprovalBinding): Promise<string> {
  return sha(legacyCanonical(value));
}

/** Generic canonical form (v2): argument keys are sorted so equivalent
 *  bindings hash equally regardless of how the caller built the object. */
export function canonicalApproval(binding: ApprovalBinding): string {
  if (!binding || typeof binding.toolId !== 'string' || !binding.toolId ||
      !binding.arguments || typeof binding.arguments !== 'object' || Array.isArray(binding.arguments)) {
    throw new TypeError('invalid_approval_binding');
  }
  const ordered = Object.keys(binding.arguments).sort().map(key => [key, binding.arguments[key]]);
  return JSON.stringify({ v: 2, toolId: binding.toolId, arguments: ordered });
}

export async function approvalDigest(binding: ApprovalBinding): Promise<string> {
  return sha(canonicalApproval(binding));
}

/** Stored state of one durable approval, as read before execution. */
export interface ApprovalBindingState {
  toolId: string;
  argumentsDigest: string;
  policyVersion: number;
  clientAuthVersion: number;
  currentAuthVersion: number;
  clientAllowedOwners: readonly string[];
  clientAllowedTools: readonly string[];
  owner: string;
}

export type ApprovalInvalidation =
  | 'policy_changed' | 'auth_changed' | 'owner_not_allowed' | 'tool_not_allowed' | 'arguments_changed';

export type ApprovalBindingVerdict = { valid: true } | { valid: false; reason: ApprovalInvalidation };

/**
 * One contract for every approvable tool: a stored approval is usable only
 * while the policy, the client authorization, the owner/tool allowlists and
 * the exact arguments still match. It is never silently rebound to newer
 * authorization; the caller must invalidate it instead.
 */
export function verifyApprovalBinding(state: ApprovalBindingState, currentArgumentsDigest: string): ApprovalBindingVerdict {
  if (state.policyVersion !== APPROVAL_POLICY_VERSION) return { valid: false, reason: 'policy_changed' };
  if (state.clientAuthVersion !== state.currentAuthVersion) return { valid: false, reason: 'auth_changed' };
  if (!state.clientAllowedOwners.includes(state.owner)) return { valid: false, reason: 'owner_not_allowed' };
  if (!state.clientAllowedTools.includes(state.toolId)) return { valid: false, reason: 'tool_not_allowed' };
  if (state.argumentsDigest !== currentArgumentsDigest) return { valid: false, reason: 'arguments_changed' };
  return { valid: true };
}
