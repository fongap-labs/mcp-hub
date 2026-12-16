/** Service-agnostic contracts between the core, connectors and adapters.
 *  They never expose a deployment platform (Cloudflare Env, D1) or raw credentials. */

export interface ConnectorDescriptor {
  id: string;
  name: string;
  version: string;
  capabilities: readonly string[];
}

export type ToolRisk = 'read' | 'write' | 'destructive';

/** Independent capability axes, enforced by core/classification.ts.
 *  Confidentiality rank and availability rank never substitute for each other. */
export const DATA_CLASSIFICATIONS = ['L1', 'L2', 'L3', 'L4'] as const;
export type DataClassification = (typeof DATA_CLASSIFICATIONS)[number];
export const AVAILABILITY_CLASSES = ['A1', 'A2', 'A3', 'A4'] as const;
export type AvailabilityClass = (typeof AVAILABILITY_CLASSES)[number];
export type ExecutionLocation = 'cloudflare' | 'private-node' | 'local-device';

export interface ToolDescriptor {
  toolId: string;
  connectorId: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  requiredPermissions: readonly string[];
  risk: ToolRisk;
}

export interface ExecutionIdentity {
  clientId: string;
  tenantId: string;
  scopes: readonly string[];
  allowedResources: readonly string[];
  allowedTools: readonly string[];
  allowedOwners: readonly string[];
  authVersion: number;
}

export type ProgressReporter = (progress: number, total?: number, message?: string) => void;

export interface ExecutionContext {
  requestId: string;
  identity: ExecutionIdentity;
  resourceId: string;
  signal?: AbortSignal;
  /** Present only when the caller opted in with a progress token. */
  reportProgress?: ProgressReporter;
  /** Confidentiality of the data handled by this execution. */
  dataClassification?: DataClassification;
  /** Where the capability executes. */
  executionLocation?: ExecutionLocation;
}

export interface ToolExecutionRequest {
  toolId: string;
  connectorId: string;
  toolName: string;
  arguments: Record<string, unknown>;
}

export interface ToolExecutionResult {
  content: unknown;
  isError?: boolean;
}

export interface ConnectorHealth {
  healthy: boolean;
  details?: string;
}

export interface Connector {
  readonly id: string;
  describe(): Promise<ConnectorDescriptor>;
  discoverTools(): Promise<ToolDescriptor[]>;
  executeTool(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult>;
  checkHealth(): Promise<ConnectorHealth>;
}

export type AuthorizationAction = 'read' | 'write' | 'destructive';

export interface AuthorizationRequest {
  identity: ExecutionIdentity;
  resourceId: string;
  toolId?: string;
  owner?: string;
  action?: AuthorizationAction;
  /** Confidentiality of the data handled by this request. */
  dataClassification?: DataClassification;
  /** Confidentiality the selected capability was approved for. */
  capabilityClassification?: DataClassification;
  /** Where the capability would execute. */
  executionLocation?: ExecutionLocation;
}

export interface AuthorizationDecision {
  allowed: boolean;
  reason?: string;
  policyVersion: number;
}

export interface PolicyEngine {
  evaluate(request: AuthorizationRequest): Promise<AuthorizationDecision>;
}

export interface CredentialRequest {
  tenantId: string;
  connectorId: string;
  subject: string;
}

/** The secret stays inside the trusted connector scope: callers pass a
 *  callback instead of receiving the raw value. */
export interface CredentialHandle {
  readonly connectorId: string;
  readonly subject: string;
  withValue<T>(use: (value: string) => Promise<T>): Promise<T>;
}

export interface CredentialProvider {
  resolve(request: CredentialRequest): Promise<CredentialHandle>;
}

export interface ExecutionEngine {
  execute(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult>;
}

export class ContractViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContractViolation';
  }
}

/** A credential reference exists but cannot be resolved in this environment. */
export class CredentialUnavailable extends Error {
  constructor(message = 'credential unavailable') {
    super(message);
    this.name = 'CredentialUnavailable';
  }
}

export function assertToolExecutionRequest(value: unknown): asserts value is ToolExecutionRequest {
  const input = value as Record<string, unknown> | null;
  for (const field of ['toolId', 'connectorId', 'toolName']) {
    if (!input || typeof input[field] !== 'string' || !(input[field] as string).trim()) throw new ContractViolation(`invalid ${field}`);
  }
  const args = input?.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new ContractViolation('invalid arguments');
}

export function assertExecutionContext(value: unknown): asserts value is ExecutionContext {
  const input = value as Record<string, unknown> | null;
  if (!input || typeof input.requestId !== 'string' || typeof input.resourceId !== 'string') throw new ContractViolation('invalid context');
  const identity = input.identity as Record<string, unknown> | null;
  if (!identity || typeof identity.clientId !== 'string' || typeof identity.tenantId !== 'string' ||
    !Array.isArray(identity.scopes) || !Array.isArray(identity.allowedResources) ||
    !Array.isArray(identity.allowedTools) || !Array.isArray(identity.allowedOwners) ||
    typeof identity.authVersion !== 'number') throw new ContractViolation('invalid identity');
}
