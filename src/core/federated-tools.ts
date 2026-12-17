import { NodeTrustError, type NodeTrustRegistry } from './node-trust.ts';

/**
 * Cross-node tool discovery with namespace isolation.
 *
 * Every tool is qualified by its owning node (`nodeId:toolName`), so two nodes
 * exposing the same tool name never shadow each other. Discovery only returns
 * tools whose node is currently trusted, unexpired and authorized for the
 * tool's capability; resolution re-checks that state on every call.
 */

export interface NodeToolDeclaration {
  name: string;
  description: string;
  /** Capability the node must be authorized for. */
  capability: string;
}

export interface NodeToolCatalog {
  nodeId: string;
  tools: readonly NodeToolDeclaration[];
}

export interface FederatedTool {
  namespace: string;
  name: string;
  qualifiedId: string;
  description: string;
  capability: string;
}

export class FederatedToolsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FederatedToolsError';
  }
}

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CAPABILITY = /^[a-z][a-z0-9._-]{0,63}$/;

export class FederatedToolRegistry {
  readonly #trust: NodeTrustRegistry;
  readonly #catalogs = new Map<string, readonly NodeToolDeclaration[]>();

  constructor(trust: NodeTrustRegistry) {
    if (!trust || typeof trust.authorize !== 'function') throw new TypeError('node_trust_registry_required');
    this.#trust = trust;
  }

  publish(catalog: NodeToolCatalog): void {
    const nodeId = catalog?.nodeId;
    if (typeof nodeId !== 'string' || !NODE_ID.test(nodeId)) throw new FederatedToolsError('invalid_node_id');
    if (!Array.isArray(catalog.tools) || catalog.tools.length === 0 || catalog.tools.length > 500) {
      throw new FederatedToolsError('invalid_tools');
    }
    const seen = new Set<string>();
    for (const tool of catalog.tools) {
      if (!tool || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name) || seen.has(tool.name)) {
        throw new FederatedToolsError('invalid_or_duplicate_tool');
      }
      if (typeof tool.description !== 'string' || tool.description.length > 2000) throw new FederatedToolsError('invalid_description');
      if (typeof tool.capability !== 'string' || !CAPABILITY.test(tool.capability)) throw new FederatedToolsError('invalid_capability');
      seen.add(tool.name);
    }
    this.#catalogs.set(nodeId, Object.freeze(catalog.tools.map(tool => Object.freeze({ ...tool }))));
  }

  withdraw(nodeId: string): boolean { return this.#catalogs.delete(nodeId); }

  #authorized(nodeId: string, capability: string): boolean {
    try { return this.#trust.authorize(nodeId, capability).allowed; }
    catch (error) { if (error instanceof NodeTrustError) return false; throw error; }
  }

  discover(filter: { allowedTools?: readonly string[]; capability?: string } = {}): FederatedTool[] {
    const allowed = filter.allowedTools === undefined ? null : new Set(filter.allowedTools);
    const discovered: FederatedTool[] = [];
    for (const [nodeId, tools] of this.#catalogs) {
      for (const tool of tools) {
        if (filter.capability !== undefined && tool.capability !== filter.capability) continue;
        if (!this.#authorized(nodeId, tool.capability)) continue;
        const qualifiedId = nodeId + ':' + tool.name;
        if (allowed && !allowed.has(qualifiedId)) continue;
        discovered.push(Object.freeze({
          namespace: nodeId, name: tool.name, qualifiedId,
          description: tool.description, capability: tool.capability,
        }));
      }
    }
    return discovered.sort((a, b) => a.qualifiedId.localeCompare(b.qualifiedId));
  }

  resolve(qualifiedId: string): FederatedTool | undefined {
    if (typeof qualifiedId !== 'string') return undefined;
    const separator = qualifiedId.lastIndexOf(':');
    if (separator <= 0) return undefined;
    const nodeId = qualifiedId.slice(0, separator);
    const name = qualifiedId.slice(separator + 1);
    const tool = this.#catalogs.get(nodeId)?.find(candidate => candidate.name === name);
    if (!tool) return undefined;
    if (!this.#authorized(nodeId, tool.capability)) return undefined;
    return Object.freeze({
      namespace: nodeId, name, qualifiedId, description: tool.description, capability: tool.capability,
    });
  }
}
