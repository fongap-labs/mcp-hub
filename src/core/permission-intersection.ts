import { classificationRank, type DataClassification } from './classification.ts';

/**
 * Effective permission for a federated call is the intersection of every
 * layer: the client authorization, the node's trust and capabilities, and the
 * tool's declared requirements. A missing element in any layer denies the
 * call; data classification can only narrow, never widen.
 */

export type NodeTrustState = 'trusted' | 'suspended' | 'revoked';

export interface ClientAuthorization {
  allowedTools: readonly string[];
  allowedOwners: readonly string[];
  scopes: readonly string[];
  maxDataClassification: DataClassification;
}

export interface NodeAuthorization {
  nodeId: string;
  trust: NodeTrustState;
  capabilities: readonly string[];
  maxDataClassification: DataClassification;
}

export interface ToolRequirement {
  qualifiedId: string;
  capability: string;
  requiredPermissions: readonly string[];
  dataClassification: DataClassification;
  owner?: string;
}

export interface PermissionLayers {
  client: ClientAuthorization;
  node: NodeAuthorization;
  tool: ToolRequirement;
}

export type PermissionDenial =
  | 'node_untrusted' | 'tool_not_authorized' | 'capability_not_granted'
  | 'owner_not_authorized' | 'missing_scope'
  | 'classification_exceeds_client' | 'classification_exceeds_node';

export interface EffectivePermission {
  allowed: boolean;
  reasons: readonly PermissionDenial[];
  /** The tool's classification after intersecting every layer. */
  dataClassification: DataClassification;
  missingScopes: readonly string[];
}

export function intersectPermissions({ client, node, tool }: PermissionLayers): EffectivePermission {
  const reasons: PermissionDenial[] = [];
  if (!node || node.trust !== 'trusted') reasons.push('node_untrusted');
  if (!client || !client.allowedTools.includes(tool.qualifiedId)) reasons.push('tool_not_authorized');
  if (!node || !node.capabilities.includes(tool.capability)) reasons.push('capability_not_granted');
  if (tool.owner !== undefined && !client.allowedOwners.map(owner => owner.toLowerCase()).includes(tool.owner.toLowerCase())) {
    reasons.push('owner_not_authorized');
  }
  const missingScopes = [...new Set(tool.requiredPermissions)].filter(permission => !client.scopes.includes(permission)).sort();
  if (missingScopes.length > 0) reasons.push('missing_scope');
  if (classificationRank(tool.dataClassification) > classificationRank(client.maxDataClassification)) {
    reasons.push('classification_exceeds_client');
  }
  if (classificationRank(tool.dataClassification) > classificationRank(node.maxDataClassification)) {
    reasons.push('classification_exceeds_node');
  }
  return Object.freeze({
    allowed: reasons.length === 0,
    reasons: Object.freeze(reasons),
    // The effective level is the tool's declared level; caps only deny, they
    // never lower it.
    dataClassification: tool.dataClassification,
    missingScopes: Object.freeze(missingScopes),
  });
}
