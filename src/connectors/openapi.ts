import {
  ContractViolation,
  type Connector, type ConnectorDescriptor, type ConnectorHealth,
  type CredentialProvider, type ExecutionContext, type ToolDescriptor,
  type ToolExecutionRequest, type ToolExecutionResult,
} from '../core/contracts.ts';
import type { NetworkPort } from '../core/ports.ts';
import { assertSafeTarget } from '../core/network-guard.ts';
import { BodyLimitError, responseTextLimited } from '../http.ts';

/**
 * Controlled OpenAPI connector: every reachable operation comes from the
 * supplied document, the base URL passes the SSRF guard, path parameters are
 * encoded, and responses are bounded. Callers can never supply an arbitrary
 * URL or method.
 */

export interface OpenApiConnectorOptions {
  id: string;
  name: string;
  document: string | Record<string, unknown>;
  network?: NetworkPort;
  credentials?: CredentialProvider;
  maxResponseBytes?: number;
}

const CONNECTOR_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
type Method = (typeof METHODS)[number];

interface Operation {
  method: Method;
  path: string;
  toolName: string;
  operation: Record<string, unknown>;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function schemaForType(type: unknown): Record<string, unknown> {
  if (type === 'integer' || type === 'number' || type === 'boolean') return { type };
  if (type === 'array') return { type: 'array', items: { type: 'string' } };
  return { type: 'string' };
}

function collectOperations(paths: Record<string, unknown>): Operation[] {
  const operations: Operation[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!path.startsWith('/') || path.length > 500) throw new ContractViolation('invalid_openapi_path');
    const pathItem = asObject(item);
    if (!pathItem) continue;
    for (const method of METHODS) {
      const operation = asObject(pathItem[method]);
      if (!operation) continue;
      const declared = typeof operation.operationId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(operation.operationId)
        ? operation.operationId
        : method + '_' + path.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
      operations.push({ method, path, toolName: declared, operation });
    }
  }
  if (operations.length === 0) throw new ContractViolation('openapi_has_no_operations');
  if (operations.length > 200) throw new ContractViolation('openapi_too_many_operations');
  return operations;
}

function inputSchema(operation: Operation): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const parameters = Array.isArray(operation.operation.parameters) ? operation.operation.parameters : [];
  for (const raw of parameters.slice(0, 50)) {
    const parameter = asObject(raw);
    if (!parameter || typeof parameter.name !== 'string') continue;
    const location = parameter.in;
    if (location !== 'path' && location !== 'query') continue;
    properties[parameter.name] = {
      ...schemaForType(parameter.schema ? asObject(parameter.schema)?.type : undefined),
      description: typeof parameter.description === 'string' ? parameter.description.slice(0, 500) : undefined,
    };
    if (parameter.required === true || location === 'path') required.push(parameter.name);
  }
  const requestBody = asObject(operation.operation.requestBody);
  if (requestBody) {
    const content = asObject(requestBody.content);
    const media = content ? asObject(content['application/json']) : null;
    properties.body = media && asObject(media.schema) ? asObject(media.schema) : { type: 'object' };
    if (requestBody.required === true) required.push('body');
  }
  return { type: 'object', properties, ...(required.length === 0 ? {} : { required }), additionalProperties: false };
}

export function createOpenApiConnector({
  id, name, document, network, credentials, maxResponseBytes = 1048576,
}: OpenApiConnectorOptions): Connector {
  if (typeof id !== 'string' || !CONNECTOR_ID.test(id)) throw new ContractViolation('invalid connector id');
  if (typeof name !== 'string' || !name.trim()) throw new ContractViolation('invalid connector name');
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 8 * 1024 * 1024) {
    throw new ContractViolation('invalid max response bytes');
  }
  let parsed: Record<string, unknown>;
  if (typeof document === 'string') {
    try { parsed = asObject(JSON.parse(document)) ?? {}; } catch { throw new ContractViolation('invalid_openapi_document'); }
  } else parsed = asObject(document) ?? {};
  if (typeof parsed.openapi !== 'string' || !parsed.openapi.startsWith('3.')) throw new ContractViolation('invalid_openapi_document');
  const paths = asObject(parsed.paths);
  if (!paths) throw new ContractViolation('invalid_openapi_document');
  const servers = Array.isArray(parsed.servers) ? parsed.servers : [];
  const serverUrl = asObject(servers[0])?.url;
  if (typeof serverUrl !== 'string') throw new ContractViolation('openapi_server_required');
  let base: URL;
  try { base = new URL(serverUrl); assertSafeTarget(base); } catch { throw new ContractViolation('unsafe_openapi_server'); }
  const operations = collectOperations(paths);
  const byTool = new Map(operations.map(operation => [id + ':' + operation.toolName, operation]));

  return {
    id,
    async describe(): Promise<ConnectorDescriptor> {
      return { id, name, version: '1.0.0', capabilities: ['tools'] };
    },
    async discoverTools(): Promise<ToolDescriptor[]> {
      return operations.map(operation => ({
        toolId: id + ':' + operation.toolName,
        connectorId: id,
        name: operation.toolName,
        description: typeof operation.operation.summary === 'string'
          ? operation.operation.summary.slice(0, 500) : operation.method.toUpperCase() + ' ' + operation.path,
        inputSchema: inputSchema(operation),
        requiredPermissions: ['mcp:read'],
        risk: operation.method === 'get' ? 'read' : 'write',
      }));
    },
    async executeTool(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult> {
      const operation = byTool.get(request.toolId);
      if (!operation || request.connectorId !== id || request.toolName !== operation.toolName) {
        throw new ContractViolation('unknown tool');
      }
      const args = request.arguments ?? {};
      let path = operation.path;
      const query = new URLSearchParams();
      const operationParameters = Array.isArray(operation.operation.parameters) ? operation.operation.parameters : [];
      const declared = new Map<string, string>();
      for (const raw of operationParameters) {
        const parameter = asObject(raw);
        if (parameter && typeof parameter.name === 'string' && (parameter.in === 'path' || parameter.in === 'query')) {
          declared.set(parameter.name, parameter.in);
        }
      }
      for (const [key, value] of Object.entries(args)) {
        if (key === 'body') continue;
        if (!declared.has(key)) throw new ContractViolation('undeclared argument');
        if (declared.get(key) === 'path') path = path.replace('{' + key + '}', encodeURIComponent(String(value)));
        else query.set(key, String(value));
      }
      if (/\{[^}]+\}/.test(path)) throw new ContractViolation('missing path parameter');
      // The server URL may carry a path prefix (/v1); an absolute operation path
      // must not drop it.
      const target = new URL(base);
      target.pathname = base.pathname.replace(/\/$/, '') + path;
      target.search = query.toString();
      if (target.origin !== base.origin) throw new ContractViolation('cross_origin_operation');
      assertSafeTarget(target);
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (args.body !== undefined) headers['Content-Type'] = 'application/json';
      if (credentials) {
        const handle = await credentials.resolve({ tenantId: context.identity.tenantId, connectorId: id, subject: 'openapi' });
        headers.Authorization = 'Bearer ' + await handle.withValue(async value => value);
      }
      const doFetch = network ? network.fetch.bind(network) : fetch;
      let response: Response;
      try {
        response = await doFetch(target.href, {
          method: operation.method.toUpperCase(), headers, redirect: 'error',
          body: args.body === undefined ? undefined : JSON.stringify(args.body),
          signal: context.signal ?? AbortSignal.timeout(15000),
        });
      } catch { throw new ContractViolation('upstream_unreachable'); }
      if (!response.ok) throw new ContractViolation('upstream_http_' + response.status);
      let raw: string;
      try { raw = await responseTextLimited(response, maxResponseBytes); }
      catch (error) {
        if (error instanceof BodyLimitError) throw new ContractViolation('upstream_response_too_large');
        throw new ContractViolation('upstream_read_failed');
      }
      try { return { content: JSON.parse(raw) }; } catch { return { content: raw.slice(0, 10000) }; }
    },
    async checkHealth(): Promise<ConnectorHealth> {
      return { healthy: true, details: 'openapi_document_loaded:' + operations.length };
    },
  };
}
