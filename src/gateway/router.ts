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
  UNSUPPORTED_PROTOCOL_VERSION, isLegacyProtocolVersion, supportedProtocolVersions,
} from './protocol.ts';

type RpcId = string | number | null;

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

export async function processMcp(request: Request, env: Env, auth: McpAuth, server: McpServer, runtime?: McpRuntime): Promise<Response> {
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
  // Modern (stateless) revisions carry the version per request. Reject them
  // explicitly instead of silently interpreting them with legacy semantics.
  if (metaVersion !== null && !isLegacyProtocolVersion(metaVersion)) return json(unsupportedVersion(id ?? null, metaVersion), 400);
  if (headerVersion !== null && !isLegacyProtocolVersion(headerVersion)) return json(unsupportedVersion(id ?? null, headerVersion), 400);
  if (metaVersion !== null && headerVersion !== null && metaVersion !== headerVersion) {
    return json(rpcError(id ?? null, -32020, 'Protocol version header does not match the request metadata'), 400);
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

  if (rpc.method === 'initialize') {
    const requestedVersion = params.protocolVersion;
    if (requestedVersion !== undefined && typeof requestedVersion !== 'string') return json(rpcError(id, -32602, 'Invalid params'));
    // Legacy negotiation: a version we do not implement is answered with the
    // latest version we do implement; the client disconnects if it cannot.
    const version = isLegacyProtocolVersion(requestedVersion) ? requestedVersion : LATEST_LEGACY_PROTOCOL_VERSION;
    return json(rpcResult(id, {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: server.name, title: `${BRAND_NAME} · ${server.title} · ${BRAND_SOURCE} (Independent)`, version: BRAND_VERSION.slice(1) },
      instructions: `${server.module.description} ${server.module.instructions}`,
    }));
  }
  if (rpc.method === 'ping') return json(rpcResult(id, {}));
  const allowedTools = server.module.listTools(env, auth).filter(tool => auth.allowedTools.includes(toolPolicyId(server.module.id, tool.name)));
  if (rpc.method === 'tools/list') return boundedResult(id, { tools: allowedTools });
  if (rpc.method === 'tools/call') {
    const name = params.name;
    const tool = typeof name === 'string' ? allowedTools.find(candidate => candidate.name === name) : undefined;
    if (!tool) return json(rpcError(id, -32602, 'Unknown or unauthorized tool'));
    const args = params.arguments ?? {};
    if (!args || typeof args !== 'object' || Array.isArray(args)) return json(rpcError(id, -32602, 'Invalid arguments'));
    try {
      const result = await activeRuntime.execution.execute(
        { toolId: toolPolicyId(server.module.id, tool.name), connectorId: server.module.id, toolName: tool.name, arguments: args as DataObject },
        { requestId: activeRuntime.random.id(), identity, resourceId: server.id },
      );
      return boundedResult(id, resultText(result.content));
    } catch (error) {
      if (error instanceof InvalidToolArguments) return json(rpcError(id, -32602, `Invalid arguments: ${error.message}`));
      if (error instanceof ToolNotAuthorized) return json(rpcError(id, -32602, 'Unknown or unauthorized tool'));
      return json(rpcResult(id, toolError(error instanceof McpPublicError ? error.message : 'Operation failed')));
    }
  }
  return json(rpcError(id, -32601, 'Method not found'));
}
