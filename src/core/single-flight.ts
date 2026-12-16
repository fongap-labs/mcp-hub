/**
 * Coalesces concurrent identical work and optionally caches completed
 * results under the same key (idempotent replay). Bounded by entry count and
 * TTL. Errors are shared only with the concurrent waiters and never cached.
 */
export interface SingleFlightOptions {
  maxEntries?: number;
  /** 0 disables result caching; concurrent calls still share the work. */
  ttlMs?: number;
  now?: () => number;
}

interface Entry<V> {
  state: 'in-flight' | 'completed';
  promise: Promise<V>;
  expiresAt: number;
}

export class SingleFlight<K, V> {
  readonly #entries = new Map<K, Entry<V>>();
  readonly #maxEntries: number;
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor({ maxEntries = 128, ttlMs = 0, now = Date.now }: SingleFlightOptions = {}) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 10000) throw new TypeError('invalid_max_entries');
    if (!Number.isFinite(ttlMs) || ttlMs < 0) throw new TypeError('invalid_ttl');
    this.#maxEntries = maxEntries;
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  get size(): number { return this.#entries.size; }

  run(key: K, work: () => Promise<V>): Promise<V> {
    const existing = this.#entries.get(key);
    if (existing) {
      if (existing.state === 'in-flight' || existing.expiresAt > this.#now()) return existing.promise;
      this.#entries.delete(key);
    }
    const promise = work().then(
      value => {
        const entry = this.#entries.get(key);
        if (entry && entry.promise === promise) {
          if (this.#ttlMs > 0) {
            entry.state = 'completed';
            entry.expiresAt = this.#now() + this.#ttlMs;
          } else {
            this.#entries.delete(key);
          }
        }
        return value;
      },
      error => {
        const entry = this.#entries.get(key);
        if (entry && entry.promise === promise) this.#entries.delete(key);
        throw error;
      },
    );
    this.#entries.set(key, { state: 'in-flight', promise, expiresAt: 0 });
    this.#evict();
    return promise;
  }

  #evict(): void {
    const now = this.#now();
    for (const [key, entry] of this.#entries) {
      if (entry.state === 'completed' && entry.expiresAt <= now) this.#entries.delete(key);
    }
    while (this.#entries.size > this.#maxEntries) {
      const completed = [...this.#entries].find(([, entry]) => entry.state === 'completed');
      if (!completed) break;
      this.#entries.delete(completed[0]);
    }
  }
}
