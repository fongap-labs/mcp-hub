import { sha } from './util.ts';

/** Bump when the approval eligibility rules change: stored approvals from an
 *  older policy version are not executable. */
export const APPROVAL_POLICY_VERSION = 1;
export const GITHUB_CREATE_ISSUE_TOOL = 'github:github_create_issue';

export interface ApprovalBinding {
  toolId: string;
  owner: string;
  repo: string;
  title: string;
  body: string;
}

function canonical(value: ApprovalBinding): string {
  // Fixed field order: the digest must be reproducible from the stored row.
  return JSON.stringify({
    toolId: value.toolId,
    owner: value.owner.toLowerCase(),
    repo: value.repo,
    title: value.title,
    body: value.body,
  });
}

export async function approvalArgumentsDigest(value: ApprovalBinding): Promise<string> {
  return sha(canonical(value));
}
