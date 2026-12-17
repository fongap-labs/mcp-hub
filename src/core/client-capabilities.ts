/**
 * Client capabilities travel with every modern request in
 * `_meta['io.modelcontextprotocol/clientCapabilities']`. The server must not
 * rely on a capability the client did not declare, so the shape is validated
 * once here and exposed through narrow helpers.
 */

export interface ClientCapabilities {
  roots?: Record<string, unknown>;
  sampling?: Record<string, unknown>;
  elicitation?: Record<string, unknown>;
  extensions?: Readonly<Record<string, Record<string, unknown>>>;
  [key: string]: unknown;
}

export type ClientFeature = 'roots' | 'sampling' | 'elicitation';

export class ClientCapabilityError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = 'ClientCapabilityError';
  }
}

function objectOrThrow(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ClientCapabilityError('invalid_' + label);
  return value as Record<string, unknown>;
}

/** Validates the declared capabilities; unknown top-level keys are kept for
 *  forward compatibility. */
export function assertClientCapabilities(value: unknown): ClientCapabilities {
  const capabilities = objectOrThrow(value, 'client_capabilities');
  for (const feature of ['roots', 'sampling', 'elicitation'] as const) {
    if (capabilities[feature] !== undefined) objectOrThrow(capabilities[feature], feature);
  }
  if (capabilities.extensions !== undefined) {
    const extensions = objectOrThrow(capabilities.extensions, 'extensions');
    for (const [id, settings] of Object.entries(extensions)) {
      if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*\/[A-Za-z0-9._-]+$/.test(id)) {
        throw new ClientCapabilityError('invalid_extension_id');
      }
      objectOrThrow(settings, 'extension_settings');
    }
  }
  return capabilities as ClientCapabilities;
}

/** True only when the client explicitly declared the feature on this request. */
export function clientSupports(capabilities: ClientCapabilities | undefined, feature: ClientFeature): boolean {
  return capabilities?.[feature] !== undefined;
}

export function supportedExtensions(capabilities: ClientCapabilities | undefined): string[] {
  return Object.keys(capabilities?.extensions ?? {}).sort();
}

/** An extension is usable only when both sides advertise it. */
export function extensionNegotiated(capabilities: ClientCapabilities | undefined,
  serverExtensions: readonly string[], id: string): boolean {
  return serverExtensions.includes(id) && supportedExtensions(capabilities).includes(id);
}
