import type { ToolDescriptor } from './contracts.ts';

/**
 * Versioned tool catalogs with change detection.
 *
 * A catalog snapshot is content-addressed: the digest covers only stable
 * declaration fields, with sorted keys and tool order, so re-discovery that
 * returns the same tools never bumps the version. A changed catalog bumps the
 * version and raises a pending `notifications/tools/list_changed` marker that
 * is cleared only when the client is notified (acknowledged).
 */

export interface CatalogDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: number;
}

export interface CatalogSnapshot {
  connectorId: string;
  version: number;
  digest: string;
  tools: readonly ToolDescriptor[];
  pendingNotification: boolean;
}

export interface CatalogUpdate {
  snapshot: CatalogSnapshot;
  diff: CatalogDiff;
  /** True when a list-changed notification must be sent. */
  notify: boolean;
}

const CONNECTOR_ID = /^[a-z][a-z0-9._-]{0,63}$/;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value as Record<string, unknown>).sort()
      .map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key]))
      .join(',') + '}';
  }
  return JSON.stringify(value ?? null);
}

function stableTool(tool: ToolDescriptor): string {
  return canonical({
    toolId: tool.toolId, name: tool.name, description: tool.description,
    inputSchema: tool.inputSchema, outputSchema: tool.outputSchema ?? null,
    requiredPermissions: [...tool.requiredPermissions].sort(), risk: tool.risk,
  });
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Order-independent digest of the stable declaration content. */
export function catalogDigest(tools: readonly ToolDescriptor[]): string {
  if (!Array.isArray(tools)) throw new TypeError('invalid_tools');
  const entries = tools.map(tool => {
    if (!tool || typeof tool.toolId !== 'string' || !tool.toolId) throw new TypeError('invalid_tool');
    return [tool.toolId, stableTool(tool)] as const;
  }).sort(([left], [right]) => left.localeCompare(right));
  return fnv1a(entries.map(([id, content]) => id + '=' + content).join('\n'));
}

export function diffCatalogs(previous: readonly ToolDescriptor[], next: readonly ToolDescriptor[]): CatalogDiff {
  const before = new Map(previous.map(tool => [tool.toolId, stableTool(tool)]));
  const after = new Map(next.map(tool => [tool.toolId, stableTool(tool)]));
  const added = [...after.keys()].filter(id => !before.has(id)).sort();
  const removed = [...before.keys()].filter(id => !after.has(id)).sort();
  const changed = [...after.keys()].filter(id => before.has(id) && before.get(id) !== after.get(id)).sort();
  const unchanged = [...after.keys()].filter(id => before.get(id) === after.get(id)).length;
  return { added, removed, changed, unchanged };
}

export function toolsListChanged(connectorId: string, version: number): {
  jsonrpc: '2.0'; method: 'notifications/tools/list_changed'; params: Record<string, unknown>;
} {
  if (typeof connectorId !== 'string' || !CONNECTOR_ID.test(connectorId)) throw new TypeError('invalid_connector_id');
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('invalid_version');
  return {
    jsonrpc: '2.0', method: 'notifications/tools/list_changed',
    params: { _meta: { 'io.modelcontextprotocol/catalogVersion': version, 'io.modelcontextprotocol/connectorId': connectorId } },
  };
}

export class ToolCatalog {
  readonly #snapshots = new Map<string, CatalogSnapshot>();

  update(connectorId: string, tools: readonly ToolDescriptor[]): CatalogUpdate {
    if (typeof connectorId !== 'string' || !CONNECTOR_ID.test(connectorId)) throw new TypeError('invalid_connector_id');
    const digest = catalogDigest(tools);
    const previous = this.#snapshots.get(connectorId);
    if (previous && previous.digest === digest) {
      return {
        snapshot: previous,
        diff: { added: [], removed: [], changed: [], unchanged: tools.length },
        notify: previous.pendingNotification,
      };
    }
    const diff = previous
      ? diffCatalogs(previous.tools, tools)
      : { added: tools.map(tool => tool.toolId).sort(), removed: [], changed: [], unchanged: 0 };
    const snapshot: CatalogSnapshot = Object.freeze({
      connectorId,
      version: previous ? previous.version + 1 : 1,
      digest,
      tools: Object.freeze(tools.map(tool => Object.freeze({ ...tool }))),
      // The first discovery answers a client request; later changes are pushes.
      pendingNotification: previous !== undefined,
    });
    this.#snapshots.set(connectorId, snapshot);
    return { snapshot, diff, notify: snapshot.pendingNotification };
  }

  /** Called after the list-changed notification was delivered. */
  acknowledge(connectorId: string): number {
    const snapshot = this.#snapshots.get(connectorId);
    if (!snapshot) throw new Error('unknown_connector');
    if (snapshot.pendingNotification) {
      this.#snapshots.set(connectorId, Object.freeze({ ...snapshot, pendingNotification: false }));
    }
    return snapshot.version;
  }

  get(connectorId: string): CatalogSnapshot | undefined { return this.#snapshots.get(connectorId); }

  list(): CatalogSnapshot[] {
    return [...this.#snapshots.values()].sort((a, b) => a.connectorId.localeCompare(b.connectorId));
  }
}
