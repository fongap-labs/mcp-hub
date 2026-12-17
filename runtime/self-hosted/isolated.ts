import type { NetworkPort } from '../../src/core/ports.ts';

/**
 * Isolated deployment network: only explicitly allowlisted hosts are reachable.
 * Used when the hub runs offline or air-gapped, so no implicit outbound
 * request (telemetry, model, upstream) can leave the process.
 */

export interface IsolatedNetworkOptions {
  allowedHosts?: readonly string[];
  /** Permit plain HTTP to loopback hosts (local MCP servers). */
  allowLoopback?: boolean;
  fetchImpl?: typeof fetch;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export function createIsolatedNetwork({
  allowedHosts = [], allowLoopback = false, fetchImpl = fetch,
}: IsolatedNetworkOptions = {}): NetworkPort {
  if (!Array.isArray(allowedHosts) || !allowedHosts.every(host => typeof host === 'string' && host.length > 0)) {
    throw new TypeError('invalid_allowed_hosts');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('invalid_fetch');
  const allowed = new Set(allowedHosts.map(host => host.toLowerCase()));
  return Object.freeze({
    fetch: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      let url: URL;
      try { url = new URL(raw); } catch { return Promise.reject(new Error('isolated_network_blocked')); }
      if (url.username || url.password) return Promise.reject(new Error('isolated_network_blocked'));
      const loopback = LOOPBACK.has(url.hostname);
      const hostAllowed = allowed.has(url.hostname.toLowerCase());
      if (!hostAllowed && !(allowLoopback && loopback)) return Promise.reject(new Error('isolated_network_blocked'));
      if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) {
        return Promise.reject(new Error('isolated_network_blocked'));
      }
      return fetchImpl(input, init);
    },
  });
}

/** Environment overrides for isolated mode: no central queue is implied. */
export function isolatedEnvironment(): Record<string, string> {
  return { MCP_ISOLATED_MODE: 'enabled' };
}
