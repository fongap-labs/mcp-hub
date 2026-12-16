import type { ToolRisk } from './contracts.ts';

/**
 * Deterministic tool index for discovery. It only indexes declarations that
 * already exist in the module registry; it is not a second catalog. Results
 * are always filtered by the caller's authorization before being returned.
 */

export interface IndexedTool {
  toolId: string;
  moduleId: string;
  name: string;
  description: string;
  tags?: readonly string[];
  risk?: ToolRisk;
}

export interface ToolSearchOptions {
  limit?: number;
  /** Only these tool IDs may be returned (authorization filter). */
  allowedToolIds?: readonly string[];
}

export interface ToolSearchHit {
  tool: IndexedTool;
  score: number;
}

const MAX_LIMIT = 100;
const CJK = '\u4e00-\u9fff';

function tokenize(value: string): string[] {
  return value.toLowerCase().split(new RegExp(`[^a-z0-9${CJK}]+`, 'u')).filter(Boolean);
}

export class ToolIndex {
  readonly #tools = new Map<string, IndexedTool>();

  add(tool: IndexedTool): this {
    if (!tool || typeof tool.toolId !== 'string' || !tool.toolId ||
        typeof tool.moduleId !== 'string' || !tool.moduleId ||
        typeof tool.name !== 'string' || !tool.name ||
        typeof tool.description !== 'string' ||
        this.#tools.has(tool.toolId)) {
      throw new TypeError('invalid_or_duplicate_tool');
    }
    this.#tools.set(tool.toolId, Object.freeze({ ...tool }));
    return this;
  }

  addAll(tools: readonly IndexedTool[]): this {
    for (const tool of tools) this.add(tool);
    return this;
  }

  get size(): number { return this.#tools.size; }

  /** Stable catalog order, independent of insertion order. */
  list(): IndexedTool[] {
    return [...this.#tools.values()].sort((a, b) => a.toolId.localeCompare(b.toolId));
  }

  search(query: string, options: ToolSearchOptions = {}): ToolSearchHit[] {
    const limit = options.limit ?? 10;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new TypeError('invalid_limit');
    const allowed = options.allowedToolIds === undefined ? null : new Set(options.allowedToolIds);
    const terms = tokenize(typeof query === 'string' ? query : '');
    const hits: ToolSearchHit[] = [];
    for (const tool of this.#tools.values()) {
      if (allowed && !allowed.has(tool.toolId)) continue;
      const name = tool.name.toLowerCase();
      const tags = (tool.tags ?? []).map(tag => tag.toLowerCase());
      const haystack = [name, tool.description.toLowerCase(), ...tags].join(' ');
      let score = 0;
      for (const term of terms) {
        if (name === term) score += 8;
        else if (name.includes(term)) score += 4;
        if (tags.includes(term)) score += 3;
        if (haystack.includes(term)) score += 2;
      }
      if (terms.length === 0 || score > 0) hits.push({ tool, score });
    }
    hits.sort((a, b) => b.score - a.score || a.tool.toolId.localeCompare(b.tool.toolId));
    return hits.slice(0, limit);
  }
}
