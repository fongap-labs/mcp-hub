/**
 * Node health tracking with fault isolation and controlled drain.
 *
 * A node is isolated (no new work) after consecutive failures, recovers only
 * after consecutive successes, and can be drained deliberately for shutdown
 * without losing its underlying health classification. State transitions are
 * explicit and the snapshot is deterministic.
 */

export type NodeHealthState = 'healthy' | 'unhealthy' | 'draining' | 'offline';

export interface NodeHealthRecord {
  nodeId: string;
  state: NodeHealthState;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastCheckedAt: number;
  lastSuccessAt: number | null;
}

export interface NodeHealthOptions {
  failureThreshold?: number;
  recoveryThreshold?: number;
  now?: () => number;
}

interface InternalRecord {
  failures: number;
  successes: number;
  lastCheckedAt: number;
  lastSuccessAt: number | null;
  draining: boolean;
  offline: boolean;
}

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

export class NodeHealthMonitor {
  readonly #records = new Map<string, InternalRecord>();
  readonly #failureThreshold: number;
  readonly #recoveryThreshold: number;
  readonly #now: () => number;

  constructor({ failureThreshold = 3, recoveryThreshold = 2, now = Date.now }: NodeHealthOptions = {}) {
    for (const [value, label] of [[failureThreshold, 'failure_threshold'], [recoveryThreshold, 'recovery_threshold']] as const) {
      if (!Number.isSafeInteger(value) || value < 1 || value > 100) throw new TypeError('invalid_' + label);
    }
    this.#failureThreshold = failureThreshold;
    this.#recoveryThreshold = recoveryThreshold;
    this.#now = now;
  }

  #record(nodeId: string): InternalRecord {
    if (typeof nodeId !== 'string' || !NODE_ID.test(nodeId)) throw new TypeError('invalid_node_id');
    const record = this.#records.get(nodeId);
    if (!record) throw new Error('unknown_node');
    return record;
  }

  register(nodeId: string): NodeHealthRecord {
    if (typeof nodeId !== 'string' || !NODE_ID.test(nodeId)) throw new TypeError('invalid_node_id');
    if (this.#records.has(nodeId)) throw new Error('duplicate_node');
    this.#records.set(nodeId, { failures: 0, successes: 0, lastCheckedAt: this.#now(), lastSuccessAt: null, draining: false, offline: false });
    return this.#view(nodeId);
  }

  #state(record: InternalRecord): NodeHealthState {
    if (record.offline) return 'offline';
    if (record.draining) return 'draining';
    return record.failures >= this.#failureThreshold ? 'unhealthy' : 'healthy';
  }

  #view(nodeId: string): NodeHealthRecord {
    const record = this.#records.get(nodeId)!;
    return Object.freeze({
      nodeId,
      state: this.#state(record),
      consecutiveFailures: record.failures,
      consecutiveSuccesses: record.successes,
      lastCheckedAt: record.lastCheckedAt,
      lastSuccessAt: record.lastSuccessAt,
    });
  }

  recordSuccess(nodeId: string): NodeHealthRecord {
    const record = this.#record(nodeId);
    record.lastCheckedAt = this.#now();
    record.lastSuccessAt = record.lastCheckedAt;
    if (record.failures >= this.#failureThreshold) {
      // Isolated nodes recover only after consecutive successes.
      record.successes += 1;
      if (record.successes >= this.#recoveryThreshold) { record.failures = 0; record.successes = 0; }
    } else {
      record.failures = 0;
      record.successes = 0;
    }
    return this.#view(nodeId);
  }

  recordFailure(nodeId: string): NodeHealthRecord {
    const record = this.#record(nodeId);
    record.successes = 0;
    record.failures += 1;
    record.lastCheckedAt = this.#now();
    return this.#view(nodeId);
  }

  /** Controlled shutdown: stop accepting new work, keep the classification. */
  drain(nodeId: string): NodeHealthRecord { this.#record(nodeId).draining = true; return this.#view(nodeId); }
  resume(nodeId: string): NodeHealthRecord { this.#record(nodeId).draining = false; return this.#view(nodeId); }
  markOffline(nodeId: string): NodeHealthRecord { this.#record(nodeId).offline = true; return this.#view(nodeId); }
  markOnline(nodeId: string): NodeHealthRecord { this.#record(nodeId).offline = false; return this.#view(nodeId); }

  /** Only a fully healthy node takes new work. */
  acceptsWork(nodeId: string): boolean {
    return this.#state(this.#record(nodeId)) === 'healthy';
  }

  snapshot(): NodeHealthRecord[] {
    return [...this.#records.keys()].sort().map(nodeId => this.#view(nodeId));
  }
}
