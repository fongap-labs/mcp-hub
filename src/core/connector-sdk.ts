import {
  ContractViolation,
  type Connector, type ConnectorDescriptor, type ConnectorHealth,
  type ExecutionContext, type ToolDescriptor, type ToolExecutionRequest, type ToolExecutionResult,
} from './contracts.ts';

/**
 * Minimal connector SDK: a connector is a validated declaration plus one
 * execution function. The returned Connector is frozen and only executes tools
 * it actually declared, so a connector can never reach another's tools.
 */

export interface ConnectorDefinition {
  id: string;
  name: string;
  version: string;
  capabilities?: readonly string[];
  tools: readonly ToolDescriptor[];
  execute(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult>;
  checkHealth?(): Promise<ConnectorHealth>;
}

export function defineConnector(definition: ConnectorDefinition): Connector {
  if (!definition || typeof definition.id !== 'string' || !definition.id ||
      typeof definition.name !== 'string' || !definition.name ||
      typeof definition.version !== 'string' || !definition.version) {
    throw new ContractViolation('invalid connector identity');
  }
  const tools = definition.tools;
  if (!Array.isArray(tools) || tools.length === 0) throw new ContractViolation('invalid tools');
  const toolIds = new Set<string>();
  for (const tool of tools) {
    if (!tool || typeof tool.toolId !== 'string' || !tool.toolId || toolIds.has(tool.toolId)) {
      throw new ContractViolation('duplicate or invalid tool');
    }
    if (tool.connectorId !== definition.id) throw new ContractViolation('tool connector mismatch');
    toolIds.add(tool.toolId);
  }
  if (typeof definition.execute !== 'function') throw new ContractViolation('invalid execute');
  if (definition.checkHealth !== undefined && typeof definition.checkHealth !== 'function') {
    throw new ContractViolation('invalid health check');
  }
  const frozenTools = Object.freeze(tools.map(tool => Object.freeze({ ...tool })));
  const descriptor: ConnectorDescriptor = Object.freeze({
    id: definition.id,
    name: definition.name,
    version: definition.version,
    capabilities: Object.freeze([...(definition.capabilities ?? ['tools'])]),
  });
  const checkHealth = definition.checkHealth;
  return Object.freeze({
    id: definition.id,
    describe: async () => descriptor,
    discoverTools: async () => [...frozenTools],
    executeTool: async (request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult> => {
      if (!request || request.connectorId !== definition.id || !toolIds.has(request.toolId)) {
        throw new ContractViolation('unknown tool');
      }
      return definition.execute(request, context);
    },
    checkHealth: async () => (checkHealth ? checkHealth() : { healthy: true }),
  });
}
