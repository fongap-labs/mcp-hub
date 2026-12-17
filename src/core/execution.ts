import {
  ContractViolation, assertExecutionContext, assertToolExecutionRequest,
  type Connector, type ConnectorHealth, type ExecutionContext, type ExecutionEngine, type PolicyEngine,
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
 *  explicit so no connector is reachable implicitly. Disabled connectors are
 *  invisible to the execution engine and can be upgraded only when healthy. */
export class ConnectorRegistry {
  readonly #connectors = new Map<string, Connector>();
  readonly #disabled = new Set<string>();

  register(connector: Connector): this {
    if (!connector.id || this.#connectors.has(connector.id)) throw new ContractViolation(`duplicate connector ${connector.id}`);
    this.#connectors.set(connector.id, connector);
    this.#disabled.delete(connector.id);
    return this;
  }

  disable(id: string): this {
    if (!this.#connectors.has(id)) throw new ContractViolation('unknown connector');
    this.#disabled.add(id);
    return this;
  }

  enable(id: string): this {
    if (!this.#connectors.has(id)) throw new ContractViolation('unknown connector');
    this.#disabled.delete(id);
    return this;
  }

  isEnabled(id: string): boolean { return this.#connectors.has(id) && !this.#disabled.has(id); }

  get(id: string): Connector | undefined {
    return this.isEnabled(id) ? this.#connectors.get(id) : undefined;
  }

  list(): Connector[] {
    return [...this.#connectors.values()].filter(connector => !this.#disabled.has(connector.id));
  }

  /** Swaps in a new implementation only after it reports healthy; the current
   *  connector stays active otherwise. */
  async upgrade(connector: Connector): Promise<{ previousVersion: string; version: string }> {
    const current = this.#connectors.get(connector.id);
    if (!current) throw new ContractViolation('unknown connector');
    const health = await connector.checkHealth();
    if (!health.healthy) throw new ContractViolation('connector_unhealthy');
    const [previous, next] = await Promise.all([current.describe(), connector.describe()]);
    this.#connectors.set(connector.id, connector);
    return { previousVersion: previous.version, version: next.version };
  }

  async health(id: string): Promise<ConnectorHealth> {
    const connector = this.#connectors.get(id);
    if (!connector) throw new ContractViolation('unknown connector');
    return connector.checkHealth();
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
