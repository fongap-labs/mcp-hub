import {
  ContractViolation,
  type Connector, type ConnectorDescriptor, type ConnectorHealth,
  type CredentialProvider, type ExecutionContext, type ToolDescriptor,
  type ToolExecutionRequest, type ToolExecutionResult,
} from '../core/contracts.ts';
import type { NetworkPort } from '../core/ports.ts';
import { assertSafeTarget } from '../core/network-guard.ts';
import { responseTextLimited, BodyLimitError } from '../http.ts';

/**
 * Connects the Hub to an upstream MCP server over Streamable HTTP.
 *
 * Tools are discovered from the upstream declaration (never guessed), every
 * call is bounded, and credentials are resolved per request and sent only in
 * the Authorization header - never logged or returned.
 */

export interface RemoteMcpConnectorOptions {
  id: string;
  name: string;
  endpoint: string;
  protocolVersion?: string;
  clientName?: string;
  network?: NetworkPort;
  credentials?: CredentialProvider;
  maxResponseBytes?: number;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const CONNECTOR_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const TOOL_NAME = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_TOOLS = 200;

interface JsonRpcPayload { result?: unknown; error?: unknown }

export function createRemoteMcpConnector({
  id, name, endpoint, protocolVersion = '2026-07-28', clientName = 'mcp-hub',
  network, credentials, maxResponseBytes = 1048576,
}: RemoteMcpConnectorOptions): Connector {
  if (typeof id !== 'string' || !CONNECTOR_ID.test(id)) throw new ContractViolation('invalid connector id');
  if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new ContractViolation('invalid connector name');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(protocolVersion)) throw new ContractViolation('invalid protocol version');
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 8 * 1024 * 1024) {
    throw new ContractViolation('invalid max response bytes');
  }
  let target: URL;
  try { target = new URL(endpoint); } catch { throw new ContractViolation('invalid endpoint'); }
  if (LOOPBACK.has(target.hostname)) {
    if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new ContractViolation('invalid endpoint');
  } else {
    // Public upstreams must be HTTPS and pass the SSRF guard.
    try { assertSafeTarget(target); } catch { throw new ContractViolation('unsafe endpoint'); }
  }
  let sequence = 0;

  async function call(method: string, params: Record<string, unknown>,
    context?: ExecutionContext, toolName?: string): Promise<unknown> {
    sequence += 1;
    const rpcId = sequence;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': protocolVersion,
      'Mcp-Method': method,
      ...(toolName === undefined ? {} : { 'Mcp-Name': toolName }),
    };
    if (credentials) {
      const handle = await credentials.resolve({
        tenantId: context?.identity.tenantId ?? 'default', connectorId: id, subject: 'remote-mcp',
      });
      headers.Authorization = 'Bearer ' + await handle.withValue(async value => value);
    }
    const doFetch = network ? network.fetch.bind(network) : fetch;
    let response: Response;
    try {
      response = await doFetch(target.href, {
        method: 'POST', headers, redirect: 'error',
        body: JSON.stringify({
          jsonrpc: '2.0', id: rpcId, method,
          params: {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': protocolVersion,
              'io.modelcontextprotocol/clientCapabilities': {},
              'io.modelcontextprotocol/clientInfo': { name: clientName, version: '1.0.0' },
            },
          },
        }),
        signal: context?.signal ?? AbortSignal.timeout(15000),
      });
    } catch {
      throw new ContractViolation('upstream_unreachable');
    }
    if (!response.ok) throw new ContractViolation('upstream_http_' + response.status);
    let raw: string;
    try { raw = await responseTextLimited(response, maxResponseBytes); }
    catch (error) {
      if (error instanceof BodyLimitError) throw new ContractViolation('upstream_response_too_large');
      throw new ContractViolation('upstream_read_failed');
    }
    let payload: JsonRpcPayload;
    try { payload = JSON.parse(raw) as JsonRpcPayload; } catch { throw new ContractViolation('upstream_invalid_json'); }
    if (payload.error !== undefined) throw new ContractViolation('upstream_error');
    return payload.result;
  }

  return {
    id,
    async describe(): Promise<ConnectorDescriptor> {
      return { id, name, version: '1.0.0', capabilities: ['tools'] };
    },
    async discoverTools(): Promise<ToolDescriptor[]> {
      const result = await call('tools/list', {}) as { tools?: unknown };
      if (!result || !Array.isArray(result.tools) || result.tools.length > MAX_TOOLS) {
        throw new ContractViolation('invalid_upstream_tools');
      }
      return result.tools.map((tool: { name?: unknown; description?: unknown; inputSchema?: unknown }) => {
        if (!tool || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name)) {
          throw new ContractViolation('invalid_upstream_tool');
        }
        return {
          toolId: id + ':' + tool.name,
          connectorId: id,
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description.slice(0, 2000) : '',
          inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' && !Array.isArray(tool.inputSchema)
            ? tool.inputSchema as Record<string, unknown> : { type: 'object' },
          requiredPermissions: ['mcp:read'],
          risk: 'read',
        };
      });
    },
    async executeTool(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult> {
      if (request.connectorId !== id || !request.toolId.startsWith(id + ':')) {
        throw new ContractViolation('unknown tool');
      }
      const content = await call('tools/call', { name: request.toolName, arguments: request.arguments }, context, request.toolName);
      return { content };
    },
    async checkHealth(): Promise<ConnectorHealth> {
      try {
        const result = await call('tools/list', {}) as { tools?: unknown };
        return Array.isArray(result?.tools)
          ? { healthy: true, details: 'upstream_reachable' }
          : { healthy: false, details: 'upstream_invalid' };
      } catch {
        return { healthy: false, details: 'upstream_unavailable' };
      }
    },
  };
}
