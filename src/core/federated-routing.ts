/**
 * Deterministic federated routing and version negotiation.
 *
 * A route is selected only when the node offers the requested capability at a
 * compatible version. Selection is fully ordered (preferred node, then load,
 * latency and node id) so the same inputs always pick the same provider.
 * Protocol versions are negotiated as the highest mutually supported version.
 */

import { compareVersions } from './skill-registry.ts';

export interface NodeRoute {
  nodeId: string;
  capability: string;
  capabilityVersion: string;
  /** Normalized 0..1; lower is better. */
  load?: number;
  latencyMs?: number;
}

export interface RouteRequest {
  capability: string;
  /** Minimum acceptable capability version (semver). */
  minVersion?: string;
  preferredNode?: string;
}

export type RouteSelection =
  | { nodeId: string; capabilityVersion: string }
  | { nodeId?: undefined; reason: 'no_provider' | 'version_mismatch' };

const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const CAPABILITY = /^[a-z][a-z0-9._-]{0,63}$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.]+)?$/;
// MCP protocol revisions are dates (2026-07-28) or semver.
const PROTOCOL_VERSION = /^(?:\d{4}-\d{2}-\d{2}|[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.]+)?)$/;

function bounded(value: number | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 3600000) throw new TypeError('invalid_' + label);
  return value;
}

/** Highest version supported by both sides, or undefined when none overlap. */
export function negotiateProtocolVersion(clientSupported: readonly string[], serverSupported: readonly string[]): string | undefined {
  const server = new Set(serverSupported.filter(version => PROTOCOL_VERSION.test(version)));
  const common = clientSupported.filter(version => PROTOCOL_VERSION.test(version) && server.has(version));
  if (common.length === 0) return undefined;
  return [...common].sort((a, b) => compareVersions(b, a))[0];
}

export class FederatedRouter {
  readonly #routes = new Map<string, NodeRoute[]>();

  register(route: NodeRoute): void {
    if (!route || typeof route.nodeId !== 'string' || !NODE_ID.test(route.nodeId)) throw new TypeError('invalid_node_id');
    if (typeof route.capability !== 'string' || !CAPABILITY.test(route.capability)) throw new TypeError('invalid_capability');
    if (typeof route.capabilityVersion !== 'string' || !VERSION.test(route.capabilityVersion)) throw new TypeError('invalid_capability_version');
    const normalized: NodeRoute = Object.freeze({
      nodeId: route.nodeId,
      capability: route.capability,
      capabilityVersion: route.capabilityVersion,
      ...(route.load === undefined ? {} : { load: bounded(route.load, 'load') }),
      ...(route.latencyMs === undefined ? {} : { latencyMs: bounded(route.latencyMs, 'latency') }),
    });
    const existing = (this.#routes.get(route.capability) ?? []).filter(candidate => candidate.nodeId !== route.nodeId);
    this.#routes.set(route.capability, [...existing, normalized]);
  }

  withdraw(nodeId: string): boolean {
    let removed = false;
    for (const [capability, routes] of this.#routes) {
      const remaining = routes.filter(route => route.nodeId !== nodeId);
      if (remaining.length !== routes.length) removed = true;
      if (remaining.length === 0) this.#routes.delete(capability);
      else this.#routes.set(capability, remaining);
    }
    return removed;
  }

  route(request: RouteRequest): RouteSelection {
    if (!request || typeof request.capability !== 'string' || !CAPABILITY.test(request.capability)) {
      return { reason: 'no_provider' };
    }
    const all = this.#routes.get(request.capability) ?? [];
    if (all.length === 0) return { reason: 'no_provider' };
    const compatible = request.minVersion === undefined
      ? all
      : all.filter(route => compareVersions(route.capabilityVersion, request.minVersion!) >= 0);
    if (compatible.length === 0) return { reason: 'version_mismatch' };
    const ordered = [...compatible].sort((a, b) =>
      (a.load ?? 0) - (b.load ?? 0) ||
      (a.latencyMs ?? 0) - (b.latencyMs ?? 0) ||
      a.nodeId.localeCompare(b.nodeId));
    const preferred = request.preferredNode === undefined
      ? undefined
      : ordered.find(route => route.nodeId === request.preferredNode);
    const chosen = preferred ?? ordered[0]!;
    return { nodeId: chosen.nodeId, capabilityVersion: chosen.capabilityVersion };
  }
}
