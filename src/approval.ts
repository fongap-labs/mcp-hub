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
