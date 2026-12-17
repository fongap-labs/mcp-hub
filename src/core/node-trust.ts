/**
 * Trust domain for execution nodes (HomeServer, local runner, remote node or
 * standalone capability service). A node is identified by an ID and a public
 * key fingerprint; capabilities are granted explicitly. Revocation is final
 * and expiry is evaluated at authorization time.
 */

export const NODE_KINDS = ['homeserver', 'local', 'remote', 'service'] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export type NodeState = 'trusted' | 'suspended' | 'revoked';

export interface NodeDescriptor {
  nodeId: string;
  kind: NodeKind;
  publicKeyFingerprint: string;
  capabilities: readonly string[];
  state: NodeState;
  registeredAt: number;
  expiresAt: number | null;
}

export type NodeDenial = 'unknown_node' | 'revoked' | 'suspended' | 'expired' | 'capability_missing';

export interface NodeAuthorization {
  allowed: boolean;
  reason?: NodeDenial;
  node?: NodeDescriptor;
}

export class NodeTrustError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NodeTrustError';
  }
}

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const FINGERPRINT = /^[a-f0-9]{64}$/;
const CAPABILITY = /^[a-z][a-z0-9._-]{0,63}$/;

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !NODE_ID.test(value)) throw new NodeTrustError('invalid_' + label);
  return value;
}

export class NodeTrustRegistry {
  readonly #nodes = new Map<string, NodeDescriptor>();
  readonly #now: () => number;

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.#now = now;
  }

  register(input: {
    nodeId: string; kind: NodeKind; publicKeyFingerprint: string;
    capabilities: readonly string[]; expiresAt?: number | null;
  }): NodeDescriptor {
    const nodeId = identifier(input?.nodeId, 'node_id');
    if (!NODE_KINDS.includes(input.kind)) throw new NodeTrustError('invalid_kind');
    if (typeof input.publicKeyFingerprint !== 'string' || !FINGERPRINT.test(input.publicKeyFingerprint)) {
      throw new NodeTrustError('invalid_public_key_fingerprint');
    }
    const capabilities = input.capabilities;
    if (!Array.isArray(capabilities) || capabilities.length === 0 ||
        !capabilities.every(capability => typeof capability === 'string' && CAPABILITY.test(capability)) ||
        new Set(capabilities).size !== capabilities.length) {
      throw new NodeTrustError('invalid_capabilities');
    }
    if (input.expiresAt !== undefined && input.expiresAt !== null &&
        (!Number.isSafeInteger(input.expiresAt) || input.expiresAt < 0)) {
      throw new NodeTrustError('invalid_expiry');
    }
    if (this.#nodes.has(nodeId)) throw new NodeTrustError('duplicate_node');
    const node: NodeDescriptor = Object.freeze({
      nodeId, kind: input.kind, publicKeyFingerprint: input.publicKeyFingerprint,
      capabilities: Object.freeze([...capabilities]), state: 'trusted',
      registeredAt: this.#now(), expiresAt: input.expiresAt ?? null,
    });
    this.#nodes.set(nodeId, node);
    return node;
  }

  get(nodeId: string): NodeDescriptor | undefined { return this.#nodes.get(nodeId); }

  list(filter: { state?: NodeState } = {}): NodeDescriptor[] {
    return [...this.#nodes.values()]
      .filter(node => filter.state === undefined || node.state === filter.state)
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  }

  authorize(nodeId: string, capability: string): NodeAuthorization {
    const node = this.#nodes.get(nodeId);
    if (!node) return { allowed: false, reason: 'unknown_node' };
    if (node.state === 'revoked') return { allowed: false, reason: 'revoked', node };
    if (node.state === 'suspended') return { allowed: false, reason: 'suspended', node };
    if (node.expiresAt !== null && this.#now() >= node.expiresAt) return { allowed: false, reason: 'expired', node };
    if (!node.capabilities.includes(capability)) return { allowed: false, reason: 'capability_missing', node };
    return { allowed: true, node };
  }

  #transition(nodeId: string, from: NodeState[], to: NodeState): NodeDescriptor {
    const node = this.#nodes.get(nodeId);
    if (!node) throw new NodeTrustError('unknown_node');
    if (!from.includes(node.state)) throw new NodeTrustError('invalid_node_transition');
    const next: NodeDescriptor = Object.freeze({ ...node, state: to });
    this.#nodes.set(nodeId, next);
    return next;
  }

  suspend(nodeId: string): NodeDescriptor { return this.#transition(nodeId, ['trusted'], 'suspended'); }
  restore(nodeId: string): NodeDescriptor { return this.#transition(nodeId, ['suspended'], 'trusted'); }

  /** Final: a revoked node cannot be restored or re-keyed. */
  revoke(nodeId: string): NodeDescriptor { return this.#transition(nodeId, ['trusted', 'suspended'], 'revoked'); }

  rotateKey(nodeId: string, publicKeyFingerprint: string): NodeDescriptor {
    const node = this.#nodes.get(nodeId);
    if (!node) throw new NodeTrustError('unknown_node');
    if (node.state === 'revoked') throw new NodeTrustError('invalid_node_transition');
    if (typeof publicKeyFingerprint !== 'string' || !FINGERPRINT.test(publicKeyFingerprint)) {
      throw new NodeTrustError('invalid_public_key_fingerprint');
    }
    const next: NodeDescriptor = Object.freeze({ ...node, publicKeyFingerprint });
    this.#nodes.set(nodeId, next);
    return next;
  }
}
