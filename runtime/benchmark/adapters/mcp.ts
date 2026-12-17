import type { Artifacts, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';
import { assertLoopbackBaseUrl } from './http.ts';

export interface McpAdapterOptions {
  /** Loopback MCP endpoint, e.g. http://127.0.0.1:3000/ */
  baseUrl: string;
  headers?: Record<string, string>;
  /** Modern stateless revision metadata sent with every request. */
  protocolVersion?: string;
  clientCapabilities?: Record<string, unknown>;
  clientInfo?: { name: string; version: string };
  maxResponseBytes?: number;
}

interface Exchange {
  method: string;
  id: number;
  result?: unknown;
  error?: unknown;
}

async function boundedText(response: Response, limit: number): Promise<string> {
  const text = await response.text();
  if (Buffer.byteLength(text) > limit) throw new Error('response_too_large');
  return text;
}

/**
 * MCP adapter: speaks JSON-RPC over Streamable HTTP to a loopback MCP service.
 * Capabilities are discovered by actually calling tools/list; nothing is
 * inferred from a product name.
 */
export function createMcpAdapter({
  baseUrl, headers = {}, protocolVersion = '2026-07-28', clientCapabilities = {},
  clientInfo = { name: 'mcp-hub-benchmark', version: '1.0.0' }, maxResponseBytes = 262144,
}: McpAdapterOptions): BenchmarkAdapter {
  const base = assertLoopbackBaseUrl(baseUrl);
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > 1024 * 1024) {
    throw new TypeError('invalid_max_response_bytes');
  }
  let sequence = 0;
  const calls: Array<{ name: string; arguments: unknown }> = [];
  const exchanges: Exchange[] = [];

  async function rpc(method: string, params: Record<string, unknown>, signal: AbortSignal, record = true): Promise<unknown> {
    sequence += 1;
    const id = sequence;
    const body = {
      jsonrpc: '2.0', id, method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': protocolVersion,
          'io.modelcontextprotocol/clientCapabilities': clientCapabilities,
          'io.modelcontextprotocol/clientInfo': clientInfo,
        },
      },
    };
    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': protocolVersion,
      'Mcp-Method': method,
      ...headers,
    };
    if (method === 'tools/call' && typeof params.name === 'string') requestHeaders['Mcp-Name'] = params.name;
    const response = await fetch(base, {
      method: 'POST', headers: requestHeaders, body: JSON.stringify(body), redirect: 'error', signal,
    });
    const text = await boundedText(response, maxResponseBytes);
    if (!response.ok) {
      if (record) exchanges.push({ method, id, error: { status: response.status } });
      throw new Error('mcp_http_' + response.status);
    }
    let payload: { result?: unknown; error?: unknown };
    try { payload = JSON.parse(text); } catch { throw new Error('invalid_jsonrpc_response'); }
    if (payload.error !== undefined) {
      if (record) exchanges.push({ method, id, error: payload.error });
      throw new Error('mcp_error');
    }
    if (record) exchanges.push({ method, id, result: payload.result });
    return payload.result;
  }

  return {
    id: 'mcp',
    async discoverCapabilities(): Promise<AdapterCapabilities> {
      const features = ['mcp', 'tools'];
      try {
        const result = await rpc('tools/list', {}, AbortSignal.timeout(2000), false) as { tools?: Array<{ name?: unknown }> };
        const toolCount = Array.isArray(result?.tools) ? result.tools.length : 0;
        features.push('reachable', 'tools:' + toolCount);
      } catch {
        features.push('unreachable');
      }
      return { id: 'mcp', modes: ['direct', 'scripted'], features };
    },
    async prepare(): Promise<void> {
      calls.length = 0;
      exchanges.length = 0;
    },
    async execute(step: ScenarioStep, context: AdapterContext): Promise<unknown> {
      const args = step.arguments ?? {};
      if (step.action === 'tools/list') return rpc('tools/list', args, context.signal);
      if (step.action === 'tools/call') {
        if (typeof args.name !== 'string' || !args.name) throw new Error('invalid_tool_name');
        const toolArguments = args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
          ? args.arguments as Record<string, unknown> : {};
        calls.push({ name: args.name, arguments: toolArguments });
        return rpc('tools/call', { name: args.name, arguments: toolArguments }, context.signal);
      }
      throw new Error('unknown_action:' + step.action);
    },
    async collect(): Promise<Artifacts> {
      return {
        output: exchanges,
        files: {},
        toolCalls: [...calls],
        externalModelRequests: 0,
        status: 'completed',
      };
    },
    async cancel(): Promise<void> { /* requests are bound to the run signal */ },
    async cleanup(): Promise<void> { exchanges.length = 0; calls.length = 0; },
  };
}
