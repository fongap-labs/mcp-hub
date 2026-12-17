import { createLocalMcpHost, type LocalMcpHost } from './local-mcp-host.ts';

/**
 * On-demand lifecycle for local MCP hosts: a host starts on first use, is
 * shared by concurrent callers, is reaped after an idle window, and is closed
 * deterministically on shutdown. Host count and startup are both bounded.
 */

export interface HostDefinition {
  command: readonly string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface HostManagerOptions {
  maxHosts?: number;
  idleMs?: number;
  now?: () => number;
  /** Injectable for tests; defaults to a real stdio host. */
  startHost?: (definition: HostDefinition) => LocalMcpHost;
}

interface Entry {
  host: LocalMcpHost;
  refs: number;
  lastUsedAt: number;
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

export class LocalHostManager {
  readonly #entries = new Map<string, Entry>();
  readonly #starting = new Map<string, Promise<LocalMcpHost>>();
  readonly #maxHosts: number;
  readonly #idleMs: number;
  readonly #now: () => number;
  readonly #startHost: (definition: HostDefinition) => LocalMcpHost;

  constructor({ maxHosts = 4, idleMs = 60000, now = Date.now, startHost }: HostManagerOptions = {}) {
    if (!Number.isSafeInteger(maxHosts) || maxHosts < 1 || maxHosts > 64) throw new TypeError('invalid_max_hosts');
    if (!Number.isSafeInteger(idleMs) || idleMs < 1) throw new TypeError('invalid_idle_ms');
    this.#maxHosts = maxHosts;
    this.#idleMs = idleMs;
    this.#now = now;
    this.#startHost = startHost ?? (definition => createLocalMcpHost(definition));
  }

  async #makeRoom(): Promise<void> {
    if (this.#entries.size < this.#maxHosts) return;
    await this.reap();
    if (this.#entries.size < this.#maxHosts) return;
    const oldestIdle = [...this.#entries.entries()]
      .filter(([, entry]) => entry.refs === 0)
      .sort(([, a], [, b]) => a.lastUsedAt - b.lastUsedAt)[0];
    if (!oldestIdle) throw new Error('host_capacity_exceeded');
    this.#entries.delete(oldestIdle[0]);
    await oldestIdle[1].host.close();
  }

  /** Starts on demand and shares one host between concurrent callers. */
  async acquire(key: string, definition: HostDefinition): Promise<LocalMcpHost> {
    if (typeof key !== 'string' || !KEY.test(key)) throw new TypeError('invalid_host_key');
    const existing = this.#entries.get(key);
    if (existing) {
      existing.refs += 1;
      existing.lastUsedAt = this.#now();
      return existing.host;
    }
    const inFlight = this.#starting.get(key);
    if (inFlight) {
      const host = await inFlight;
      const entry = this.#entries.get(key);
      if (entry) { entry.refs += 1; entry.lastUsedAt = this.#now(); }
      return host;
    }
    // Mark the startup as in flight before awaiting, so concurrent callers
    // never spawn a second host for the same key.
    const creation = (async () => {
      await this.#makeRoom();
      const host = await this.#startHost(definition);
      this.#entries.set(key, { host, refs: 1, lastUsedAt: this.#now() });
      return host;
    })().finally(() => { this.#starting.delete(key); });
    this.#starting.set(key, creation);
    return creation;
  }

  release(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry || entry.refs === 0) throw new Error('unknown_host');
    entry.refs -= 1;
    entry.lastUsedAt = this.#now();
  }

  /** Closes idle hosts older than the idle window; returns how many closed. */
  async reap(): Promise<number> {
    let closed = 0;
    for (const [key, entry] of [...this.#entries]) {
      if (entry.refs > 0) continue;
      if (this.#now() - entry.lastUsedAt < this.#idleMs) continue;
      this.#entries.delete(key);
      await entry.host.close();
      closed += 1;
    }
    return closed;
  }

  async drain(): Promise<void> {
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    for (const entry of entries) await entry.host.close();
  }

  stats(): { hosts: number; busy: number; idle: number } {
    const entries = [...this.#entries.values()];
    const busy = entries.filter(entry => entry.refs > 0).length;
    return { hosts: entries.length, busy, idle: entries.length - busy };
  }
}
