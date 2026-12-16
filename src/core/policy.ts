import type { AuthorizationDecision, AuthorizationRequest, PolicyEngine } from './contracts.ts';

/** Current authorization rules, expressed as one evaluable policy.
 *  The richer tenant/project model is a later stage; this preserves the
 *  existing scope, resource, tool and owner boundaries exactly. */
export const CURRENT_POLICY_VERSION = 1;

function decision(allowed: boolean, reason?: string): AuthorizationDecision {
  return { allowed, ...(reason ? { reason } : {}), policyVersion: CURRENT_POLICY_VERSION };
}

export class DefaultPolicyEngine implements PolicyEngine {
  async evaluate(request: AuthorizationRequest): Promise<AuthorizationDecision> {
    const { identity } = request;
    if (!identity.scopes.includes('mcp:read')) return decision(false, 'insufficient_scope');
    if (!identity.allowedResources.includes(request.resourceId)) return decision(false, 'resource_not_authorized');
    if (request.toolId !== undefined && !identity.allowedTools.includes(request.toolId)) return decision(false, 'tool_not_authorized');
    if (request.owner !== undefined && !identity.allowedOwners.includes(request.owner.toLowerCase())) return decision(false, 'owner_not_authorized');
    if (request.action !== undefined && request.action !== 'read' && !identity.scopes.includes('mcp:write')) return decision(false, 'write_scope_missing');
    return decision(true);
  }
}
