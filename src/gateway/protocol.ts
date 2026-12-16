/** MCP protocol versions this Worker actually implements.
 *  Modern revisions (2026-07-28 and later) are stateless: the version,
 *  client identity and capabilities travel in every request's `_meta`.
 *  Legacy revisions use the initialize handshake and remain served for
 *  existing clients (dual-era server). */
export const MODERN_PROTOCOL_VERSIONS = Object.freeze(['2026-07-28'] as const);
export const LEGACY_PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26'] as const);
export const LATEST_MODERN_PROTOCOL_VERSION = '2026-07-28';
export const LATEST_LEGACY_PROTOCOL_VERSION = '2025-11-25';
export const PROTOCOL_VERSION_HEADER = 'MCP-Protocol-Version';
export const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
export const META_CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
export const META_CLIENT_INFO = 'io.modelcontextprotocol/clientInfo';
export const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';
export const UNSUPPORTED_PROTOCOL_VERSION = -32022;

export function isModernProtocolVersion(value: unknown): value is string {
  return typeof value === 'string' && (MODERN_PROTOCOL_VERSIONS as readonly string[]).includes(value);
}

export function isLegacyProtocolVersion(value: unknown): value is string {
  return typeof value === 'string' && (LEGACY_PROTOCOL_VERSIONS as readonly string[]).includes(value);
}

export function supportedProtocolVersions(): string[] {
  return [...MODERN_PROTOCOL_VERSIONS, ...LEGACY_PROTOCOL_VERSIONS];
}
