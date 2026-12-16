import {
  ContractViolation, assertExecutionContext, assertToolExecutionRequest,
  type Connector, type ExecutionContext, type ExecutionEngine, type PolicyEngine,
  type ToolDescriptor, type ToolExecutionRequest, type ToolExecutionResult,
} from './contracts.ts';
import { validateArguments } from './schema.ts';

export class ToolNotAuthorized extends Error {
  constructor(message = 'Unknown or unauthorized tool') { super(message); this.name = 'ToolNotAuthorized'; }
}

export class InvalidToolArguments extends Error {
  constructor(message: string) { super(message); this.name = 'InvalidToolArguments'; }
}

/** Connector instances are keyed by their stable identity; registration is
 *  explicit so no connector is reachable implicitly. */
export class ConnectorRegistry {
  readonly #connectors = new Map<string, Connector>();

  register(connector: Connector): this {
    if (!connector.id || this.#connectors.has(connector.id)) throw new ContractViolation(`duplicate connector ${connector.id}`);
    this.#connectors.set(connector.id, connector);
    return this;
  }

  get(id: string): Connector | undefined {
    return this.#connectors.get(id);
  }

  list(): Connector[] {
    return [...this.#connectors.values()];
  }
}

/** Every tool call passes authorization, declaration lookup and argument
 *  validation before any connector code runs. */
export class DefaultExecutionEngine implements ExecutionEngine {
  readonly #connectors: ConnectorRegistry;
  readonly #policy: PolicyEngine;

  constructor(connectors: ConnectorRegistry, policy: PolicyEngine) {
    this.#connectors = connectors;
    this.#policy = policy;
  }

  async execute(request: ToolExecutionRequest, context: ExecutionContext): Promise<ToolExecutionResult> {
    assertToolExecutionRequest(request);
    assertExecutionContext(context);
    const connector = this.#connectors.get(request.connectorId);
    if (!connector) throw new ContractViolation('unknown connector');
    const tool: ToolDescriptor | undefined = (await connector.discoverTools()).find(candidate => candidate.toolId === request.toolId);
    if (!tool) throw new ToolNotAuthorized();
    const decision = await this.#policy.evaluate({
      identity: context.identity, resourceId: context.resourceId, toolId: request.toolId, action: tool.risk,
    });
    if (!decision.allowed) throw new ToolNotAuthorized();
    const validation = validateArguments(tool.inputSchema, request.arguments);
    if (!validation.ok) throw new InvalidToolArguments(validation.message ?? 'invalid arguments');
    return connector.executeTool(request, context);
  }
}
