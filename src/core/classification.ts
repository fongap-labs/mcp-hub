import {
  AVAILABILITY_CLASSES, DATA_CLASSIFICATIONS,
  type AvailabilityClass, type DataClassification, type ExecutionLocation, type ToolRisk,
} from './contracts.ts';

/**
 * Capability availability and data confidentiality are independent axes.
 * They must never be conflated: a private-only capability can still handle
 * public data, and a cloud capability can be restricted to low-classification
 * data. Every capability declaration states both explicitly.
 */

export { AVAILABILITY_CLASSES, DATA_CLASSIFICATIONS };
export type { AvailabilityClass, DataClassification, ExecutionLocation };

export const AVAILABILITY_MEANINGS: Readonly<Record<AvailabilityClass, string>> = Object.freeze({
  A1: 'cloud-independent',
  A2: 'multi-node-high-availability',
  A3: 'private-node-only',
  A4: 'device-specific',
});

export const CLASSIFICATION_MEANINGS: Readonly<Record<DataClassification, string>> = Object.freeze({
  L1: 'public',
  L2: 'restricted',
  L3: 'confidential',
  L4: 'strict',
});

export function isAvailabilityClass(value: unknown): value is AvailabilityClass {
  return typeof value === 'string' && (AVAILABILITY_CLASSES as readonly string[]).includes(value);
}

export function isDataClassification(value: unknown): value is DataClassification {
  return typeof value === 'string' && (DATA_CLASSIFICATIONS as readonly string[]).includes(value);
}

export function isExecutionLocation(value: unknown): value is ExecutionLocation {
  return value === 'cloudflare' || value === 'private-node' || value === 'local-device';
}

function rank<T extends string>(values: readonly T[], value: T): number {
  return values.indexOf(value);
}

/** Higher rank means stricter confidentiality. */
export function classificationRank(value: DataClassification): number {
  return rank(DATA_CLASSIFICATIONS, value);
}

/** Higher rank means less independent availability. */
export function availabilityRank(value: AvailabilityClass): number {
  return rank(AVAILABILITY_CLASSES, value);
}

/** The stricter level always wins; a request can never lower a declared level. */
export function stricterClassification(a: DataClassification, b: DataClassification): DataClassification {
  return classificationRank(a) >= classificationRank(b) ? a : b;
}

/**
 * Where data of a given classification may be processed. L4 never leaves the
 * local device; L3 requires an approved private environment. Opaque references
 * to higher-classification data may still traverse the control plane, which is
 * a routing concern handled outside this contract.
 */
export function executionAllowed(classification: DataClassification, location: ExecutionLocation): boolean {
  if (classification === 'L4') return location === 'local-device';
  if (classification === 'L3') return location !== 'cloudflare';
  return true;
}

export interface OutputPolicy {
  allowedFields?: readonly string[];
  maxPrecision?: number;
  allowRawContent?: boolean;
  resultTtlMs?: number;
}

export interface FallbackPolicy {
  mode: 'none' | 'equivalent';
  /** Capability IDs that provide an equivalent implementation and version. */
  equivalentCapabilities?: readonly string[];
}

export interface CapabilityDeclaration {
  capabilityId: string;
  version: string;
  provider: string;
  capabilityType: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  requiredPermissions: readonly string[];
  riskLevel: ToolRisk;
  dataClassification: DataClassification;
  availabilityClass: AvailabilityClass;
  executionLocations: readonly ExecutionLocation[];
  resourceRequirements?: Record<string, unknown>;
  timeoutPolicy?: { timeoutMs: number };
  outputPolicy?: OutputPolicy;
  fallbackPolicy?: FallbackPolicy;
}

export class CapabilityDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CapabilityDeclarationError';
  }
}

const RISK_LEVELS: readonly ToolRisk[] = ['read', 'write', 'destructive'];

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)) {
    throw new CapabilityDeclarationError('invalid_' + label);
  }
  return value;
}

export function assertCapabilityDeclaration(value: unknown): asserts value is CapabilityDeclaration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CapabilityDeclarationError('invalid_capability_declaration');
  }
  const declaration = value as Record<string, unknown>;
  identifier(declaration.capabilityId, 'capability_id');
  identifier(declaration.version, 'version');
  identifier(declaration.provider, 'provider');
  identifier(declaration.capabilityType, 'capability_type');
  if (typeof declaration.description !== 'string' || !declaration.description.trim()) {
    throw new CapabilityDeclarationError('invalid_description');
  }
  for (const key of ['inputSchema', 'outputSchema']) {
    const schema = declaration[key];
    if (schema === undefined && key === 'outputSchema') continue;
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      throw new CapabilityDeclarationError('invalid_' + key);
    }
  }
  if (!Array.isArray(declaration.requiredPermissions) ||
      !declaration.requiredPermissions.every(permission => typeof permission === 'string')) {
    throw new CapabilityDeclarationError('invalid_required_permissions');
  }
  if (!RISK_LEVELS.includes(declaration.riskLevel as ToolRisk)) {
    throw new CapabilityDeclarationError('invalid_risk_level');
  }
  if (!isDataClassification(declaration.dataClassification)) {
    throw new CapabilityDeclarationError('invalid_data_classification');
  }
  if (!isAvailabilityClass(declaration.availabilityClass)) {
    throw new CapabilityDeclarationError('invalid_availability_class');
  }
  const locations = declaration.executionLocations;
  if (!Array.isArray(locations) || locations.length === 0 ||
      !locations.every(isExecutionLocation) || new Set(locations).size !== locations.length) {
    throw new CapabilityDeclarationError('invalid_execution_locations');
  }
  const classification = declaration.dataClassification;
  const availability = declaration.availabilityClass;
  if (classification === 'L4' && !(locations.length === 1 && locations[0] === 'local-device')) {
    throw new CapabilityDeclarationError('strict_classification_requires_local_execution');
  }
  if (classification === 'L3' && locations.includes('cloudflare')) {
    throw new CapabilityDeclarationError('confidential_classification_forbids_cloud_execution');
  }
  if (availability === 'A1' && !locations.includes('cloudflare')) {
    throw new CapabilityDeclarationError('cloud_independent_requires_cloud_execution');
  }
  if ((availability === 'A3' || availability === 'A4') && locations.includes('cloudflare')) {
    throw new CapabilityDeclarationError('private_availability_forbids_cloud_execution');
  }
  const fallback = declaration.fallbackPolicy;
  let fallbackMode: 'none' | 'equivalent' | undefined;
  if (fallback !== undefined) {
    if (!fallback || typeof fallback !== 'object' || Array.isArray(fallback)) {
      throw new CapabilityDeclarationError('invalid_fallback_policy');
    }
    const policy = fallback as Record<string, unknown>;
    if (policy.mode !== 'none' && policy.mode !== 'equivalent') {
      throw new CapabilityDeclarationError('invalid_fallback_mode');
    }
    fallbackMode = policy.mode;
    if (policy.mode === 'equivalent' &&
        (!Array.isArray(policy.equivalentCapabilities) || policy.equivalentCapabilities.length === 0 ||
          !policy.equivalentCapabilities.every(id => typeof id === 'string' && id.length > 0))) {
      throw new CapabilityDeclarationError('equivalent_fallback_requires_capabilities');
    }
  }
  if (availability === 'A2' && fallbackMode !== 'equivalent') {
    throw new CapabilityDeclarationError('high_availability_requires_equivalent_fallback');
  }
  if (availability === 'A4' && fallbackMode === 'equivalent') {
    throw new CapabilityDeclarationError('device_specific_cannot_claim_equivalent_fallback');
  }
  const timeout = declaration.timeoutPolicy;
  if (timeout !== undefined && (!timeout || typeof timeout !== 'object' ||
      !Number.isSafeInteger((timeout as Record<string, unknown>).timeoutMs) ||
      ((timeout as Record<string, unknown>).timeoutMs as number) <= 0)) {
    throw new CapabilityDeclarationError('invalid_timeout_policy');
  }
  const output = declaration.outputPolicy;
  if (output !== undefined && (!output || typeof output !== 'object' || Array.isArray(output))) {
    throw new CapabilityDeclarationError('invalid_output_policy');
  }
}
