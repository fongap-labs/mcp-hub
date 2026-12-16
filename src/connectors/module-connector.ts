import type { Env, McpAuth } from '../types.ts';
import type { ConnectorRuntime, McpServer } from '../gateway/types.ts';
import { toolPolicyId } from '../gateway/registry.ts';
import { BRAND_VERSION } from '../brand.ts';
import type {
  Connector, ConnectorDescriptor, ConnectorHealth,
  ExecutionContext, ExecutionIdentity, ToolDescriptor, ToolExecutionRequest, ToolExecutionResult,
} from '../core/contracts.ts';

/* Discovery needs the complete declaration set; caller authorization is
   applied afterwards by the policy engine and the tools/list filter. */
const catalogAuth = (): McpAuth => ({
  clientId: 'tool-catalog', scopes: ['mcp:read', 'mcp:write'], allowedOwners: [],
  allowedResources: [], allowedTools: [], authVersion: 0,
});

const authFor = (identity: ExecutionIdentity): McpAuth => ({
  clientId: identity.clientId, scopes: [...identity.scopes], allowedOwners: [...identity.allowedOwners],
  allowedResources: [...identity.allowedResources], allowedTools: [...identity.allowedTools], authVersion: identity.authVersion,
});

/** Adapts one declared MCP module to the platform-neutral Connector contract. */
export class ModuleConnector implements Connector {
  readonly id: string;
  readonly #server: McpServer;
  readonly #env: Env;
  readonly #runtime: ConnectorRuntime;

  constructor(server: McpServer, env: Env, runtime: ConnectorRuntime = {}) {
    this.#server = server;
    this.#env = env;
    this.#runtime = runtime;
    this.id = server.module.id;
  }

  async describe(): Promise<ConnectorDescriptor> {
    return { id: this.id, name: this.#server.name, version: BRAND_VERSION.slice(1), capabilities: ['tools'] };
  }

  async discoverTools(): Promise<ToolDescriptor[]> {
    return this.#server.module.listTools(this.#env, catalogAuth()).map(tool => ({
      toolId: toolPolicyId(this.id, tool.name),
      connectorId: this.id,
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
      requiredPermissions: tool.risk && tool.risk !== 'read' ? ['mcp:read', 'mcp:write'] : ['mcp:read'],
      risk: tool.risk ?? 'read',
    }));
  }

  async executeTool(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult> {
    const runtime: ConnectorRuntime = {
      ...this.#runtime,
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      ...(context.reportProgress === undefined ? {} : { reportProgress: context.reportProgress }),
    };
    const content = await this.#server.module.callTool(
      request.toolName, request.arguments, this.#env, authFor(context.identity), runtime,
    );
    return { content };
  }

  async checkHealth(): Promise<ConnectorHealth> {
    const checkedAt = this.#runtime.clock?.isoNow();
    try {
      await this.#env.MCP_DB.prepare('SELECT 1 AS ok').first();
      return { healthy: true, details: `database_reachable${checkedAt ? ` checked_at=${checkedAt}` : ''}` };
    } catch {
      return { healthy: false, details: 'database_unavailable' };
    }
  }
}
