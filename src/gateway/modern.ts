import type { DataObject } from '../types.ts';
import type { McpServer } from './types.ts';
import { BRAND_VERSION } from '../brand.ts';
import { assertClientCapabilities, type ClientCapabilities } from '../core/client-capabilities.ts';
import {
  META_CLIENT_CAPABILITIES, META_CLIENT_INFO, META_PROTOCOL_VERSION, META_SERVER_INFO,
  PROTOCOL_VERSION_HEADER, UNSUPPORTED_PROTOCOL_VERSION,
  isModernProtocolVersion, supportedProtocolVersions,
} from './protocol.ts';

/** MCP-reserved error codes for the modern (stateless) revision. */
export const HEADER_MISMATCH = -32020;
export const MISSING_CLIENT_CAPABILITY = -32021;

/** Freshness hint for results that depend only on the deployment and caller. */
export const MODERN_CACHE_TTL_MS = 300000;

export interface ModernRequestMeta {
  protocolVersion: string;
  clientCapabilities: ClientCapabilities;
  clientInfo?: unknown;
}

export type ModernValidation =
  | { ok: true; meta: ModernRequestMeta }
  | { ok: false; status: number; code: number; message: string; data?: unknown };

/** Methods whose `params` carry the value mirrored in the Mcp-Name header. */
const NAME_HEADER_SOURCE: Readonly<Record<string, 'name' | 'uri'>> = Object.freeze({
  'tools/call': 'name',
  'resources/read': 'uri',
  'prompts/get': 'name',
});

function mismatch(message: string): ModernValidation {
  return { ok: false, status: 400, code: HEADER_MISMATCH, message: 'Header mismatch: ' + message };
}

/** Decode the `=?base64?...?=` sentinel defined for header values. */
export function decodeHeaderValue(value: string): string {
  const match = /^=\?base64\?(.*)\?=$/.exec(value);
  if (!match || match[1] === undefined) return value;
  let encoded = match[1].replace(/-/g, '+').replace(/_/g, '/');
  while (encoded.length % 4) encoded += '=';
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return value;
  }
}

/**
 * Validates the modern request envelope: per-request `_meta` metadata and the
 * mirrored Streamable HTTP headers. Any disagreement between header and body
 * is a HeaderMismatch, because intermediaries may route on the header while
 * the server executes the body.
 */
export function validateModernRequest(
  request: Request, method: string, params: DataObject, meta: DataObject,
): ModernValidation {
  const headerVersion = request.headers.get(PROTOCOL_VERSION_HEADER);
  const declaredVersion = meta[META_PROTOCOL_VERSION];
  if (headerVersion === null) return mismatch('MCP-Protocol-Version header is required');
  if (typeof declaredVersion !== 'string') {
    return mismatch('io.modelcontextprotocol/protocolVersion is required in _meta');
  }
  if (headerVersion !== declaredVersion) {
    return mismatch(`MCP-Protocol-Version '${headerVersion}' does not match body value '${declaredVersion}'`);
  }
  if (!isModernProtocolVersion(declaredVersion)) {
    return {
      ok: false, status: 400, code: UNSUPPORTED_PROTOCOL_VERSION, message: 'Unsupported protocol version',
      data: { supported: supportedProtocolVersions(), requested: declaredVersion },
    };
  }
  const methodHeader = request.headers.get('Mcp-Method');
  if (methodHeader === null) return mismatch('Mcp-Method header is required');
  if (methodHeader !== method) return mismatch(`Mcp-Method '${methodHeader}' does not match body value '${method}'`);
  const nameSource = NAME_HEADER_SOURCE[method];
  if (nameSource !== undefined) {
    const expected = params[nameSource];
    const nameHeader = request.headers.get('Mcp-Name');
    if (nameHeader === null) return mismatch('Mcp-Name header is required for ' + method);
    if (typeof expected !== 'string' || decodeHeaderValue(nameHeader) !== expected) {
      return mismatch('Mcp-Name header value does not match the request body');
    }
  }
  const rawCapabilities = meta[META_CLIENT_CAPABILITIES];
  if (rawCapabilities === undefined) {
    return {
      ok: false, status: 400, code: -32602,
      message: 'Invalid params: io.modelcontextprotocol/clientCapabilities is required in _meta',
    };
  }
  let clientCapabilities: ClientCapabilities;
  try {
    clientCapabilities = assertClientCapabilities(rawCapabilities);
  } catch {
    return {
      ok: false, status: 400, code: -32602,
      message: 'Invalid params: io.modelcontextprotocol/clientCapabilities is malformed',
    };
  }
  const clientInfo = meta[META_CLIENT_INFO];
  return {
    ok: true,
    meta: {
      protocolVersion: declaredVersion,
      clientCapabilities,
      ...(clientInfo === undefined ? {} : { clientInfo }),
    },
  };
}

export function modernServerInfo(server: McpServer): { name: string; version: string } {
  return { name: server.name, version: BRAND_VERSION.slice(1) };
}

/**
 * Shapes a modern result: `resultType` is required, and cacheable list results
 * carry `ttlMs`/`cacheScope`. Every result advertises the server identity in
 * `_meta` so clients need no prior handshake to learn it.
 */
export function completeResult(
  server: McpServer, result: DataObject,
  cache?: { ttlMs: number; cacheScope: 'public' | 'private' },
): DataObject {
  return {
    resultType: 'complete',
    ...result,
    ...(cache ? { ttlMs: cache.ttlMs, cacheScope: cache.cacheScope } : {}),
    _meta: { [META_SERVER_INFO]: modernServerInfo(server) },
  };
}
