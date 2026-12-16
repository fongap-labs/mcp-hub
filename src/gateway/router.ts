import type { Env, McpAuth, DataObject } from '../types.ts';
import type { McpServer } from './types.ts';
import { McpPublicError } from './errors.ts';
import { redact } from './redaction.ts';
import { BRAND_NAME, BRAND_SOURCE, BRAND_VERSION } from '../brand.ts';
import { encoder, json } from '../util.ts';
import { requestTextLimited, BodyLimitError } from '../http.ts';
import { toolPolicyId } from './registry.ts';
import { createServerRuntime, type McpRuntime } from './runtime.ts';
import type { ExecutionIdentity } from '../core/contracts.ts';
import { InvalidToolArguments, ToolNotAuthorized } from '../core/execution.ts';
import {
  LATEST_LEGACY_PROTOCOL_VERSION, META_PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER,
  UNSUPPORTED_PROTOCOL_VERSION, isLegacyProtocolVersion, isModernProtocolVersion,
  supportedProtocolVersions,
} from './protocol.ts';
import {
  MODERN_CACHE_TTL_MS, completeResult, validateModernRequest,
} from './modern.ts';
import { openSubscriptionStream, progressStream, type ProgressReporter } from './stream.ts';
import { validateArguments } from '../core/schema.ts';

type RpcId = string | number | null;

type ToolCallOutcome =
  | { result: unknown }
  | { error: { code: number; message: string; data?: unknown } };

const DEFAULT_TOOL_TIMEOUT_MS = 30000;
const MAX_TOOL_TIMEOUT_MS = 120000;

class ToolTimeoutError extends Error {
  constructor() { super('tool_timeout'); this.name = 'ToolTimeoutError'; }
}

function toolTimeoutMs(timeoutMs: number | undefined): number {
  return typeof timeoutMs === 'number' && Number.isSafeInteger(timeoutMs) && timeoutMs > 0
    ? Math.min(timeoutMs, MAX_TOOL_TIMEOUT_MS)
    : DEFAULT_TOOL_TIMEOUT_MS;
}

function timeoutRejection(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new ToolTimeoutError());
    else signal.addEventListener('abort', () => reject(new ToolTimeoutError()), { once: true });
  });
}

export const MAX_REQUEST_BYTES = 65536;
// Mirrors the request cap so a single tool call cannot exhaust Worker memory
// or egress bandwidth with an unbounded result.
export const MAX_RESPONSE_BYTES = 65536;

function rpcResult(id: RpcId, result: unknown) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id: RpcId, code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

function unsupportedVersion(id: RpcId, requested: string) {
  return rpcError(id, UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version',
    { supported: supportedProtocolVersions(), requested });
}

function boundedResult(id: RpcId, result: unknown): Response {
  const body = JSON.stringify(rpcResult(id, result));
  if (encoder.encode(body).byteLength > MAX_RESPONSE_BYTES) return json(rpcError(id, -32003, 'Response too large'), 413);
  return json(rpcResult(id, result));
}

function resultText(data: unknown) {
  return { content: [{ type: 'text', text: redact(JSON.stringify(data)) }] };
}

function toolError(message: string) {
  return { isError: true, content: [{ type: 'text', text: redact(message) }] };
}

function objectOrEmpty(value: unknown): DataObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as DataObject : {};
}

/** Capabilities are declared from what the module actually implements. */
function moduleCapabilities(server: McpServer): DataObject {
  const module = server.module;
  return {
    tools: { listChanged: false },
    ...(module.listResources || module.readResource ? { resources: { listChanged: false } } : {}),
    ...(module.listPrompts || module.getPrompt ? { prompts: { listChanged: false } } : {}),
  };
}

function resultFor(modern: boolean, server: McpServer, result: DataObject,
  cache?: { ttlMs: number; cacheScope: 'public' | 'private' }): DataObject {
  return modern ? completeResult(server, result, cache) : result;
}

function primitiveFailure(id: RpcId, error: unknown): Response {
  if (error instanceof McpPublicError) return json(rpcError(id, -32602, error.message));
  return json(rpcError(id, -32603, 'Internal error'));
}

// Opaque cursor pagination for list RPCs. Page size is server-chosen.
const LIST_PAGE_SIZE = 50;

function encodeCursor(offset: number): string {
  return btoa(JSON.stringify({ list: 'tools', offset }));
}

function decodeCursor(cursor: unknown): number | null {
  if (cursor === undefined) return 0;
  if (typeof cursor !== 'string' || cursor.length > 512) return null;
  try {
    const parsed = JSON.parse(atob(cursor)) as { list?: unknown; offset?: unknown };
    if (parsed.list !== 'tools' || !Number.isSafeInteger(parsed.offset) || (parsed.offset as number) < 0) return null;
    return parsed.offset as number;
  } catch {
    return null;
  }
}

export async function processMcp(request: Request, env: Env, auth: McpAuth, server: McpServer, runtime?: McpRuntime): Promise<Response> {
  // DNS-rebinding protection: a present Origin must match the deployment.
  const requestOrigin = request.headers.get('Origin');
  if (requestOrigin !== null) {
    let expectedOrigin: string | null = null;
    try { expectedOrigin = env.MCP_PUBLIC_URL ? new URL(env.MCP_PUBLIC_URL).origin : null; } catch { expectedOrigin = null; }
    if (expectedOrigin === null || requestOrigin !== expectedOrigin) {
      return json({ error: 'Invalid origin' }, 403);
    }
  }
  if (request.method === 'GET' || request.method === 'DELETE') return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(request.headers.get('Content-Type') || '').toLowerCase().includes('application/json')) return json({ error: 'Content type must be application/json' }, 415);
  let raw: string;
  try {
    raw = await requestTextLimited(request, MAX_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof BodyLimitError) return json({ error: 'Request too large' }, 413);
    return json(rpcError(null, -32700, 'Parse error'));
  }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return json(rpcError(null, -32700, 'Parse error')); }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return json(rpcError(null, -32600, 'Invalid request'));
  const rpc = parsed as DataObject;
  if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') return json(rpcError(null, -32600, 'Invalid request'));
  const id = Object.hasOwn(rpc, 'id') ? rpc.id : undefined;
  if (id !== undefined && typeof id !== 'number' && typeof id !== 'string') return json(rpcError(null, -32600, 'Invalid request'));
  const params = objectOrEmpty(rpc.params);
  const meta = objectOrEmpty(params._meta ?? rpc._meta);
  const metaVersion = typeof meta[META_PROTOCOL_VERSION] === 'string' ? meta[META_PROTOCOL_VERSION] as string : null;
  const headerVersion = request.headers.get(PROTOCOL_VERSION_HEADER);
  // Era selection: modern requests declare version, capabilities and identity
  // per request; legacy requests use the initialize handshake. A dual-era
  // server serves both on the same endpoint.
  const modern = isModernProtocolVersion(metaVersion) ||
    (metaVersion === null && isModernProtocolVersion(headerVersion));
  if (modern) {
    const validation = validateModernRequest(request, rpc.method, params, meta);
    if (!validation.ok) {
      return json(rpcError(id ?? null, validation.code, validation.message, validation.data), validation.status);
    }
  } else {
    // Legacy contract: reject modern metadata and mismatched headers instead
    // of silently interpreting them with handshake semantics.
    if (metaVersion !== null && !isLegacyProtocolVersion(metaVersion)) return json(unsupportedVersion(id ?? null, metaVersion), 400);
    if (headerVersion !== null && !isLegacyProtocolVersion(headerVersion)) return json(unsupportedVersion(id ?? null, headerVersion), 400);
    if (metaVersion !== null && headerVersion !== null && metaVersion !== headerVersion) {
      return json(rpcError(id ?? null, -32020, 'Protocol version header does not match the request metadata'), 400);
    }
  }
  if (id === undefined) return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  const activeRuntime = runtime ?? createServerRuntime(env, server);
  // mcp.ts stays a compatibility entrypoint: legacy callers may omit the
  // OAuth-issued identity fields. Complete them with stable defaults so the
  // execution contract remains strict without rejecting those callers.
  const identity: ExecutionIdentity = {
    clientId: auth.clientId || 'legacy', tenantId: 'default', scopes: auth.scopes,
    allowedResources: auth.allowedResources, allowedTools: auth.allowedTools,
    allowedOwners: auth.allowedOwners, authVersion: auth.authVersion ?? 0,
  };
  const access = await activeRuntime.policy.evaluate({ identity, resourceId: server.id });
  if (!access.allowed) {
    return json(rpcError(id, -32001, access.reason === 'insufficient_scope' ? 'Insufficient scope' : 'Resource is not authorized'), 403);
  }

  if (modern) {
    if (rpc.method === 'server/discover') {
      return boundedResult(id, completeResult(server, {
        supportedVersions: supportedProtocolVersions(),
        capabilities: moduleCapabilities(server),
        instructions: `${server.module.description} ${server.module.instructions}`,
      }, { ttlMs: MODERN_CACHE_TTL_MS, cacheScope: 'public' }));
    }
    if (rpc.method === 'subscriptions/listen') {
      const subscription = openSubscriptionStream(request, id, params);
      if (!subscription.ok) return json(rpcError(id, -32602, subscription.message), 400);
      return subscription.response;
    }
    // The stateless revision removed the handshake and ping.
    if (rpc.method === 'initialize' || rpc.method === 'ping') {
      return json(rpcError(id, -32601, 'Method not found'), 404);
    }
  } else {
    if (rpc.method === 'initialize') {
      const requestedVersion = params.protocolVersion;
      if (requestedVersion !== undefined && typeof requestedVersion !== 'string') return json(rpcError(id, -32602, 'Invalid params'));
      // Legacy negotiation: a version we do not implement is answered with the
      // latest version we do implement; the client disconnects if it cannot.
      const version = isLegacyProtocolVersion(requestedVersion) ? requestedVersion : LATEST_LEGACY_PROTOCOL_VERSION;
      return json(rpcResult(id, {
        protocolVersion: version,
        capabilities: moduleCapabilities(server),
        serverInfo: { name: server.name, title: `${BRAND_NAME} · ${server.title} · ${BRAND_SOURCE} (Independent)`, version: BRAND_VERSION.slice(1) },
        instructions: `${server.module.description} ${server.module.instructions}`,
      }));
    }
    if (rpc.method === 'ping') return json(rpcResult(id, {}));
  }
  const allowedTools = server.module.listTools(env, auth).filter(tool => auth.allowedTools.includes(toolPolicyId(server.module.id, tool.name)));
  if (rpc.method === 'tools/list') {
    const offset = decodeCursor(params.cursor);
    if (offset === null) return json(rpcError(id, -32602, 'Invalid cursor'));
    const page = allowedTools.slice(offset, offset + LIST_PAGE_SIZE);
    const nextOffset = offset + LIST_PAGE_SIZE;
    const list = { tools: page, ...(nextOffset < allowedTools.length ? { nextCursor: encodeCursor(nextOffset) } : {}) };
    return boundedResult(id, modern
      ? completeResult(server, list, { ttlMs: MODERN_CACHE_TTL_MS, cacheScope: 'private' })
      : list);
  }
  if (rpc.method === 'tools/call') {
    const name = params.name;
    const tool = typeof name === 'string' ? allowedTools.find(candidate => candidate.name === name) : undefined;
    if (!tool) return json(rpcError(id, -32602, 'Unknown or unauthorized tool'));
    const args = params.arguments ?? {};
    if (!args || typeof args !== 'object' || Array.isArray(args)) return json(rpcError(id, -32602, 'Invalid arguments'));
    const progressToken = meta.progressToken;
    if (progressToken !== undefined && typeof progressToken !== 'string' && typeof progressToken !== 'number') {
      return json(rpcError(id, -32602, 'Invalid params: progressToken'));
    }
    const execute = async (report?: ProgressReporter): Promise<ToolCallOutcome> => {
      try {
        // The connector sees one signal that fires on client disconnect or on
        // the tool deadline; the deadline alone rejects the gateway response.
        const deadline = AbortSignal.timeout(toolTimeoutMs(tool.timeoutMs));
        const signal = AbortSignal.any([request.signal, deadline]);
        const execution = activeRuntime.execution.execute(
          { toolId: toolPolicyId(server.module.id, tool.name), connectorId: server.module.id, toolName: tool.name, arguments: args as DataObject },
          {
            requestId: activeRuntime.random.id(), identity, resourceId: server.id, signal,
            ...(report ? { reportProgress: report } : {}),
          },
        );
        const result = await Promise.race([execution, timeoutRejection(deadline)]);
        const content = resultText(result.content);
        if (modern && tool.outputSchema !== undefined) {
          const validation = validateArguments(tool.outputSchema, result.content);
          if (!validation.ok) {
            return { error: { code: -32603, message: 'Invalid structured output: ' + (validation.message ?? 'schema mismatch') } };
          }
          return { result: completeResult(server, { ...content, structuredContent: result.content }) };
        }
        return { result: modern ? completeResult(server, content) : content };
      } catch (error) {
        if (error instanceof ToolTimeoutError) {
          const failure = toolError('Tool execution timed out');
          return { result: modern ? completeResult(server, failure) : failure };
        }
        if (error instanceof InvalidToolArguments) return { error: { code: -32602, message: `Invalid arguments: ${error.message}` } };
        if (error instanceof ToolNotAuthorized) return { error: { code: -32602, message: 'Unknown or unauthorized tool' } };
        const failure = toolError(error instanceof McpPublicError ? error.message : 'Operation failed');
        return { result: modern ? completeResult(server, failure) : failure };
      }
    };
    // Progress notifications require a response stream, so the caller's
    // progress token selects SSE for this request.
    if (modern && progressToken !== undefined) {
      return progressStream(request, id, progressToken, async report => {
        const outcome = await execute(report);
        if ('result' in outcome &&
            encoder.encode(JSON.stringify(rpcResult(id, outcome.result))).byteLength > MAX_RESPONSE_BYTES) {
          return { error: { code: -32003, message: 'Response too large' } };
        }
        return outcome;
      });
    }
    const outcome = await execute();
    if ('error' in outcome) return json(rpcError(id, outcome.error.code, outcome.error.message, outcome.error.data));
    return boundedResult(id, outcome.result);
  }
  if (rpc.method === 'resources/list' || rpc.method === 'resources/templates/list' || rpc.method === 'resources/read' ||
      rpc.method === 'prompts/list' || rpc.method === 'prompts/get') {
    const module = server.module;
    const unsupported = (): Response => json(rpcError(id, -32601, 'Method not found'), modern ? 404 : 200);
    if (rpc.method === 'resources/list') {
      if (!module.listResources) return unsupported();
      const resources = await module.listResources(env, auth);
      return boundedResult(id, resultFor(modern, server, { resources },
        { ttlMs: MODERN_CACHE_TTL_MS, cacheScope: 'private' }));
    }
    if (rpc.method === 'resources/templates/list') {
      if (!module.listResourceTemplates) return unsupported();
      const resourceTemplates = await module.listResourceTemplates(env, auth);
      return boundedResult(id, resultFor(modern, server, { resourceTemplates },
        { ttlMs: MODERN_CACHE_TTL_MS, cacheScope: 'private' }));
    }
    if (rpc.method === 'resources/read') {
      if (!module.readResource) return unsupported();
      const uri = params.uri;
      if (typeof uri !== 'string' || !uri) return json(rpcError(id, -32602, 'Invalid params'));
      try {
        const { contents } = await module.readResource(uri, env, auth);
        return boundedResult(id, resultFor(modern, server, { contents },
          { ttlMs: MODERN_CACHE_TTL_MS, cacheScope: 'private' }));
      } catch (error) { return primitiveFailure(id, error); }
    }
    if (rpc.method === 'prompts/list') {
      if (!module.listPrompts) return unsupported();
      const prompts = await module.listPrompts(env, auth);
      return boundedResult(id, resultFor(modern, server, { prompts },
        { ttlMs: MODERN_CACHE_TTL_MS, cacheScope: 'private' }));
    }
    // prompts/get
    if (!module.getPrompt) return unsupported();
    const name = params.name;
    if (typeof name !== 'string' || !name) return json(rpcError(id, -32602, 'Invalid params'));
    const rawArgs = params.arguments ?? {};
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return json(rpcError(id, -32602, 'Invalid params'));
    const promptArgs: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawArgs)) {
      if (typeof value !== 'string') return json(rpcError(id, -32602, 'Invalid params'));
      promptArgs[key] = value;
    }
    try {
      const prompt = await module.getPrompt(name, promptArgs, env, auth);
      return boundedResult(id, resultFor(modern, server, {
        messages: prompt.messages,
        ...(prompt.description === undefined ? {} : { description: prompt.description }),
      }));
    } catch (error) { return primitiveFailure(id, error); }
  }
  return json(rpcError(id, -32601, 'Method not found'), modern ? 404 : 200);
}
