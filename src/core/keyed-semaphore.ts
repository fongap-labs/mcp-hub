/**
 * Bounded concurrency with per-key quotas (connector, client or tenant) and a
 * global ceiling. The queue is FIFO and bounded: overload rejects instead of
 * growing without limit. Callers release exactly once; release is idempotent.
 */

export interface KeyedSemaphoreOptions {
  maxPerKey?: number;
  maxGlobal?: number;
  maxQueue?: number;
}

export interface AcquireOptions {
  signal?: AbortSignal;
}

export class CapacityExceededError extends Error {
  constructor() { super('capacity_exceeded'); this.name = 'CapacityExceededError'; }
}

export class AcquireAbortedError extends Error {
  constructor() { super('acquire_aborted'); this.name = 'AcquireAbortedError'; }
}

interface Waiter {
  key: string;
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

export class KeyedSemaphore {
  readonly #maxPerKey: number;
  readonly #maxGlobal: number;
  readonly #maxQueue: number;
  readonly #active = new Map<string, number>();
  readonly #queue: Waiter[] = [];
  #activeTotal = 0;

  constructor({ maxPerKey = 4, maxGlobal = 32, maxQueue = 128 }: KeyedSemaphoreOptions = {}) {
    for (const [value, label] of [[maxPerKey, 'max_per_key'], [maxGlobal, 'max_global'], [maxQueue, 'max_queue']] as const) {
      if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('invalid_' + label);
    }
    if (maxPerKey > maxGlobal) throw new TypeError('invalid_max_per_key');
    this.#maxPerKey = maxPerKey;
    this.#maxGlobal = maxGlobal;
    this.#maxQueue = maxQueue;
  }

  stats(): { active: number; queued: number; activeKeys: number } {
    return { active: this.#activeTotal, queued: this.#queue.length, activeKeys: this.#active.size };
  }

  acquire(key: string, { signal }: AcquireOptions = {}): Promise<() => void> {
    if (typeof key !== 'string' || !key) throw new TypeError('invalid_key');
    if (signal?.aborted) return Promise.reject(new AcquireAbortedError());
    if (this.#queue.length === 0 && this.#hasCapacity(key)) {
      this.#take(key);
      return Promise.resolve(this.#releaseFor(key));
    }
    if (this.#queue.length >= this.#maxQueue) return Promise.reject(new CapacityExceededError());
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { key, resolve, reject, signal };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.#queue.indexOf(waiter);
          if (index >= 0) this.#queue.splice(index, 1);
          reject(new AcquireAbortedError());
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      this.#queue.push(waiter);
    });
  }

  #hasCapacity(key: string): boolean {
    return this.#activeTotal < this.#maxGlobal && (this.#active.get(key) ?? 0) < this.#maxPerKey;
  }

  #take(key: string): void {
    this.#active.set(key, (this.#active.get(key) ?? 0) + 1);
    this.#activeTotal += 1;
  }

  #releaseFor(key: string): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.#active.get(key) ?? 1) - 1;
      if (remaining <= 0) this.#active.delete(key); else this.#active.set(key, remaining);
      this.#activeTotal -= 1;
      this.#drain();
    };
  }

  #drain(): void {
    for (let index = 0; index < this.#queue.length && this.#activeTotal < this.#maxGlobal;) {
      const waiter = this.#queue[index]!;
      if (!this.#hasCapacity(waiter.key)) { index += 1; continue; }
      this.#queue.splice(index, 1);
      if (waiter.onAbort) waiter.signal?.removeEventListener('abort', waiter.onAbort);
      this.#take(waiter.key);
      waiter.resolve(this.#releaseFor(waiter.key));
    }
  }
}
