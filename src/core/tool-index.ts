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
  /** Argument names, so callers can search by parameter. */
  parameters?: readonly string[];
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

export interface ToolIndexOptions {
  synonyms?: Readonly<Record<string, readonly string[]>>;
}

const MAX_LIMIT = 100;
const CJK = '\u4e00-\u9fff';

/** Bilingual synonyms for the capabilities this hub actually exposes. */
const DEFAULT_SYNONYMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  repository: ['repo', '仓库'],
  repo: ['repository', '仓库'],
  仓库: ['repository', 'repo'],
  statistics: ['stats', '统计'],
  stats: ['statistics', '统计'],
  统计: ['statistics', 'stats'],
  similarity: ['相似', 'f2'],
  相似: ['similarity', 'f2'],
  f2: ['similarity', '相似'],
  issue: ['问题'],
  问题: ['issue'],
  'pull request': ['pr', '拉取请求'],
  pr: ['pull request', '拉取请求'],
  拉取请求: ['pull request', 'pr'],
});

function tokenize(value: string): string[] {
  return value.toLowerCase().split(new RegExp(`[^a-z0-9${CJK}]+`, 'u')).filter(Boolean);
}

/** Synonyms apply in both directions so a query in either language expands. */
function expandSynonyms(source: Readonly<Record<string, readonly string[]>>): ReadonlyMap<string, readonly string[]> {
  const map = new Map<string, string[]>();
  const link = (from: string, to: string): void => {
    const list = map.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    map.set(from, list);
  };
  for (const [key, values] of Object.entries(source)) {
    for (const value of values) { link(key, value); link(value, key); }
  }
  return map;
}

export class ToolIndex {
  readonly #tools = new Map<string, IndexedTool>();
  readonly #synonyms: ReadonlyMap<string, readonly string[]>;

  constructor({ synonyms }: ToolIndexOptions = {}) {
    this.#synonyms = expandSynonyms(synonyms ?? DEFAULT_SYNONYMS);
  }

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
      const parameters = (tool.parameters ?? []).map(parameter => parameter.toLowerCase());
      const tags = (tool.tags ?? []).map(tag => tag.toLowerCase());
      const haystack = [name, tool.description.toLowerCase(), ...tags, ...parameters].join(' ');
      let score = 0;
      for (const term of terms) {
        const expanded = [term, ...(this.#synonyms.get(term) ?? [])];
        for (const [position, candidate] of expanded.entries()) {
          const weight = position === 0 ? 1 : 0.5;
          if (name === candidate) score += 8 * weight;
          else if (name.includes(candidate)) score += 4 * weight;
          if (tags.includes(candidate)) score += 3 * weight;
          if (parameters.includes(candidate)) score += 3 * weight;
          if (haystack.includes(candidate)) score += 2 * weight;
        }
      }
      if (terms.length === 0 || score > 0) hits.push({ tool, score });
    }
    hits.sort((a, b) => b.score - a.score || a.tool.toolId.localeCompare(b.tool.toolId));
    return hits.slice(0, limit);
  }
}
