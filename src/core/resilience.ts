/**
 * Bounded resilience primitives for upstream calls.
 *
 * Retries are opt-in per operation: only callers that know an operation is
 * idempotent (or hold an idempotency key) may retry it. Nothing here retries
 * an external write on its own.
 */

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Fraction of the capped delay randomized for jitter, 0..1. */
  jitter: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = Object.freeze({
  maxAttempts: 3,
  baseDelayMs: 200,
  maxDelayMs: 5000,
  jitter: 0.5,
});

export interface RetryOptions {
  policy?: Partial<RetryPolicy>;
  /** Retry only when this returns true; defaults to never retrying. */
  retryOn?: (error: unknown, attempt: number) => boolean;
  /** Injected for tests; must not be used to spin without delay. */
  sleep?: (delayMs: number) => Promise<void>;
  random?: () => number;
  signal?: AbortSignal;
}

export class RetryAbortedError extends Error {
  constructor() { super('retry_aborted'); this.name = 'RetryAbortedError'; }
}

function resolvePolicy(policy: Partial<RetryPolicy> | undefined): RetryPolicy {
  const resolved = { ...DEFAULT_RETRY_POLICY, ...policy };
  if (!Number.isSafeInteger(resolved.maxAttempts) || resolved.maxAttempts < 1 || resolved.maxAttempts > 10) throw new TypeError('invalid_max_attempts');
  if (!Number.isFinite(resolved.baseDelayMs) || resolved.baseDelayMs < 0) throw new TypeError('invalid_base_delay');
  if (!Number.isFinite(resolved.maxDelayMs) || resolved.maxDelayMs < resolved.baseDelayMs) throw new TypeError('invalid_max_delay');
  if (!Number.isFinite(resolved.jitter) || resolved.jitter < 0 || resolved.jitter > 1) throw new TypeError('invalid_jitter');
  return resolved;
}

/** Equal-jitter exponential backoff: the delay stays within [capped*(1-jitter), capped]. */
export function retryDelay(attempt: number, policy: RetryPolicy, random: () => number): number {
  const capped = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
  const jittered = capped * policy.jitter * Math.min(1, Math.max(0, random()));
  return capped * (1 - policy.jitter) + jittered;
}

export async function withRetry<T>(operation: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const policy = resolvePolicy(options.policy);
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? ((delayMs: number) => new Promise<void>(resolve => { setTimeout(resolve, delayMs); }));
  let lastError: unknown;
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    if (options.signal?.aborted) throw new RetryAbortedError();
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      const retryable = options.retryOn?.(error, attempt) ?? false;
      if (!retryable || attempt === policy.maxAttempts) break;
      const delay = retryDelay(attempt, policy, random);
      await sleep(delay);
    }
  }
  throw lastError;
}

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

export class CircuitOpenError extends Error {
  constructor() { super('circuit_open'); this.name = 'CircuitOpenError'; }
}

/**
 * Three-state breaker. While open, calls fail fast; after the cooldown one
 * probe is allowed (half-open). A successful probe closes the circuit, a
 * failed probe reopens it for another cooldown.
 */
export class CircuitBreaker {
  #state: BreakerState = 'closed';
  #failures = 0;
  #openedAt = 0;
  #probing = false;
  readonly #threshold: number;
  readonly #cooldownMs: number;
  readonly #now: () => number;

  constructor({ failureThreshold = 5, cooldownMs = 30000, now = Date.now }: CircuitBreakerOptions = {}) {
    if (!Number.isSafeInteger(failureThreshold) || failureThreshold < 1) throw new TypeError('invalid_failure_threshold');
    if (!Number.isFinite(cooldownMs) || cooldownMs < 0) throw new TypeError('invalid_cooldown');
    this.#threshold = failureThreshold;
    this.#cooldownMs = cooldownMs;
    this.#now = now;
  }

  state(): BreakerState {
    if (this.#state === 'open' && this.#now() - this.#openedAt >= this.#cooldownMs) {
      this.#state = 'half-open';
      this.#probing = false;
    }
    return this.#state;
  }

  /** Consumes the single half-open probe slot; throws while the circuit is open. */
  attempt(): void {
    const state = this.state();
    if (state === 'open') throw new CircuitOpenError();
    if (state === 'half-open') {
      if (this.#probing) throw new CircuitOpenError();
      this.#probing = true;
    }
  }

  recordSuccess(): void {
    this.#failures = 0;
    this.#probing = false;
    this.#state = 'closed';
  }

  recordFailure(): void {
    this.#failures += 1;
    this.#probing = false;
    if (this.#state === 'half-open' || this.#failures >= this.#threshold) {
      this.#state = 'open';
      this.#openedAt = this.#now();
    }
  }
}
