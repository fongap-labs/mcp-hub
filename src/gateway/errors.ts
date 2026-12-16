export class McpPublicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpPublicError';
  }
}

/** JSON-RPC and MCP-reserved error codes used by the gateway. */
export const RPC_ERROR_CODES = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  HEADER_MISMATCH: -32020,
  MISSING_CLIENT_CAPABILITY: -32021,
  UNSUPPORTED_PROTOCOL_VERSION: -32022,
});

export type ErrorCategory = 'protocol' | 'authorization' | 'tool' | 'internal' | 'capacity';

export interface ErrorClassification {
  category: ErrorCategory;
  code: number;
  /** Whether resending the same request unchanged could succeed. */
  retryable: boolean;
}

/**
 * Classifies a JSON-RPC error code. Codes in -32000..-32019 are
 * implementation-defined legacy codes: only the ones this gateway actually
 * emits are given a meaning.
 */
export function classifyErrorCode(code: number): ErrorClassification {
  if (!Number.isSafeInteger(code)) throw new TypeError('invalid_error_code');
  switch (code) {
    case RPC_ERROR_CODES.HEADER_MISMATCH:
    case RPC_ERROR_CODES.MISSING_CLIENT_CAPABILITY:
    case RPC_ERROR_CODES.UNSUPPORTED_PROTOCOL_VERSION:
    case RPC_ERROR_CODES.INVALID_REQUEST:
    case RPC_ERROR_CODES.METHOD_NOT_FOUND:
    case RPC_ERROR_CODES.INVALID_PARAMS:
      return { category: 'protocol', code, retryable: false };
    case RPC_ERROR_CODES.PARSE_ERROR:
      return { category: 'protocol', code, retryable: false };
    case RPC_ERROR_CODES.INTERNAL_ERROR:
      return { category: 'internal', code, retryable: true };
    case -32001:
      return { category: 'authorization', code, retryable: false };
    case -32003:
      return { category: 'capacity', code, retryable: true };
    default:
      return { category: 'internal', code, retryable: false };
  }
}
