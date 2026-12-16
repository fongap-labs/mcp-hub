import type { DataClassification } from './contracts.ts';

/**
 * Cache entries are scoped by the full authorization context: a response
 * produced for one tenant, client, authorization version, resource, tool,
 * owner or confidentiality level is never served to another. A permission
 * change bumps authVersion, which changes the key and invalidates old entries.
 */
export interface AuthorizationScope {
  tenantId: string;
  clientId: string;
  authVersion: number;
  resourceId: string;
  toolId?: string;
  owner?: string;
  dataClassification?: DataClassification;
}

export interface AuthorizedCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
  clientId: string;
}

function field(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value) throw new TypeError('invalid_' + label);
  return value;
}

/** Canonical, unambiguous key: fixed field order, null for absent options. */
export function authorizationCacheKey(scope: AuthorizationScope): string {
  if (!Number.isSafeInteger(scope.authVersion) || scope.authVersion < 0) throw new TypeError('invalid_auth_version');
  return JSON.stringify([
    field(scope.tenantId, 'tenant_id'),
    field(scope.clientId, 'client_id'),
    scope.authVersion,
    field(scope.resourceId, 'resource_id'),
    scope.toolId ?? null,
    scope.owner === undefined ? null : scope.owner.toLowerCase(),
    scope.dataClassification ?? null,
  ]);
}

export class AuthorizedCache<V> {
  readonly #entries = new Map<string, CacheEntry<V>>();
  readonly #maxEntries: number;
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor({ maxEntries = 256, ttlMs = 60000, now = Date.now }: AuthorizedCacheOptions = {}) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 10000) throw new TypeError('invalid_max_entries');
    if (!Number.isFinite(ttlMs) || ttlMs < 0) throw new TypeError('invalid_ttl');
    this.#maxEntries = maxEntries;
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  get size(): number { return this.#entries.size; }

  get(scope: AuthorizationScope): V | undefined {
    const key = authorizationCacheKey(scope);
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.#now()) {
      this.#entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(scope: AuthorizationScope, value: V): void {
    const key = authorizationCacheKey(scope);
    this.#entries.delete(key);
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#ttlMs, clientId: scope.clientId });
    this.#evict();
  }

  /** Called after a client's policy, credentials or approval changed. */
  purgeClient(clientId: string): number {
    let removed = 0;
    for (const [key, entry] of this.#entries) {
      if (entry.clientId === clientId) { this.#entries.delete(key); removed += 1; }
    }
    return removed;
  }

  clear(): void { this.#entries.clear(); }

  #evict(): void {
    const now = this.#now();
    for (const [key, entry] of this.#entries) {
      if (entry.expiresAt <= now) this.#entries.delete(key);
    }
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done) break;
      this.#entries.delete(oldest.value);
    }
  }
}
