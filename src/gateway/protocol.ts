/** MCP protocol versions this Worker actually implements.
 *  The implementation is handshake-based (initialize), so only legacy
 *  revisions are declared. The modern stateless revision (2026-07-28) is
 *  rejected with UnsupportedProtocolVersion until it is implemented. */
export const LEGACY_PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26'] as const);
export const LATEST_LEGACY_PROTOCOL_VERSION = '2025-11-25';
export const PROTOCOL_VERSION_HEADER = 'MCP-Protocol-Version';
export const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
export const UNSUPPORTED_PROTOCOL_VERSION = -32022;

export function isLegacyProtocolVersion(value: unknown): value is string {
  return typeof value === 'string' && (LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(value);
}

export function supportedProtocolVersions(): string[] {
  return [...LEGACY_PROTOCOL_VERSIONS];
}
