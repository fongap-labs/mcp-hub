/**
 * Bounded keyed connection pool with explicit lifecycle.
 *
 * Connections are reused while healthy and idle; creation is single-flight per
 * key; capacity pressure evicts the oldest idle connection; idle connections
 * expire; and shutdown drains everything deterministically.
 */

export interface PooledConnection<T> {
  key: string;
  value: T;
  createdAt: number;
  lastUsedAt: number;
  uses: number;
}

export interface ConnectionPoolOptions<T> {
  create: (key: string) => Promise<T>;
  close?: (value: T) => Promise<void> | void;
  healthy?: (value: T) => boolean;
  maxTotal?: number;
  maxIdleMs?: number;
  now?: () => number;
}

export class ConnectionPoolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectionPoolError';
  }
}

interface Entry<T> { value: T; createdAt: number; lastUsedAt: number; uses: number; inUse: boolean }

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

export class ConnectionPool<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #creating = new Map<string, Promise<T>>();
  readonly #options: Required<Pick<ConnectionPoolOptions<T>, 'create' | 'maxTotal' | 'maxIdleMs' | 'now'>> &
    Pick<ConnectionPoolOptions<T>, 'close' | 'healthy'>;

  constructor(options: ConnectionPoolOptions<T>) {
    if (!options || typeof options.create !== 'function') throw new TypeError('pool_create_required');
    const { maxTotal = 8, maxIdleMs = 60000, now = Date.now } = options;
    if (!Number.isSafeInteger(maxTotal) || maxTotal < 1 || maxTotal > 1000) throw new TypeError('invalid_max_total');
    if (!Number.isSafeInteger(maxIdleMs) || maxIdleMs < 1) throw new TypeError('invalid_max_idle');
    this.#options = { create: options.create, maxTotal, maxIdleMs, now, close: options.close, healthy: options.healthy };
  }

  #validateKey(key: string): void {
    if (typeof key !== 'string' || !KEY.test(key)) throw new TypeError('invalid_key');
  }

  async #close(value: T): Promise<void> {
    try { await this.#options.close?.(value); } catch { /* cleanup is best effort */ }
  }

  async acquire(key: string): Promise<T> {
    this.#validateKey(key);
    const existing = this.#entries.get(key);
    if (existing && !existing.inUse) {
      const healthy = this.#options.healthy ? this.#options.healthy(existing.value) : true;
      if (healthy && this.#options.now() - existing.lastUsedAt <= this.#options.maxIdleMs) {
        existing.inUse = true;
        existing.uses += 1;
        existing.lastUsedAt = this.#options.now();
        return existing.value;
      }
      this.#entries.delete(key);
      await this.#close(existing.value);
    } else if (existing?.inUse) {
      throw new ConnectionPoolError('connection_busy');
    }

    const inFlight = this.#creating.get(key);
    if (inFlight) return inFlight;

    if (this.#entries.size >= this.#options.maxTotal) {
      const oldestIdle = [...this.#entries.entries()]
        .filter(([, entry]) => !entry.inUse)
        .sort(([, a], [, b]) => a.lastUsedAt - b.lastUsedAt)[0];
      if (!oldestIdle) throw new ConnectionPoolError('capacity_exceeded');
      this.#entries.delete(oldestIdle[0]);
      await this.#close(oldestIdle[1].value);
    }

    const creation = this.#options.create(key).then(value => {
      this.#entries.set(key, { value, createdAt: this.#options.now(), lastUsedAt: this.#options.now(), uses: 1, inUse: true });
      return value;
    }).finally(() => { this.#creating.delete(key); });
    this.#creating.set(key, creation);
    return creation;
  }

  release(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry || !entry.inUse) throw new ConnectionPoolError('unknown_connection');
    entry.inUse = false;
    entry.lastUsedAt = this.#options.now();
  }

  async invalidate(key: string): Promise<boolean> {
    const entry = this.#entries.get(key);
    if (!entry) return false;
    this.#entries.delete(key);
    await this.#close(entry.value);
    return true;
  }

  /** Closes idle connections past their idle window; returns how many. */
  async reap(): Promise<number> {
    let closed = 0;
    for (const [key, entry] of [...this.#entries]) {
      if (entry.inUse) continue;
      if (this.#options.now() - entry.lastUsedAt <= this.#options.maxIdleMs) continue;
      this.#entries.delete(key);
      await this.#close(entry.value);
      closed += 1;
    }
    return closed;
  }

  /** Shutdown: closes everything, including in-use connections. */
  async drain(): Promise<void> {
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    for (const entry of entries) await this.#close(entry.value);
  }

  stats(): { total: number; idle: number; inUse: number } {
    const entries = [...this.#entries.values()];
    const inUse = entries.filter(entry => entry.inUse).length;
    return { total: entries.length, idle: entries.length - inUse, inUse };
  }

  snapshot(): PooledConnection<T>[] {
    return [...this.#entries.entries()]
      .map(([key, entry]) => ({
        key, value: entry.value, createdAt: entry.createdAt, lastUsedAt: entry.lastUsedAt, uses: entry.uses,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }
}
