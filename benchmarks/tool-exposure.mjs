/* Interaction/context comparison for the tool exposure modes.
   Deterministic synthetic catalog; no external data.
   Run: node --experimental-strip-types benchmarks/tool-exposure.mjs */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { selectExposedTools } from '../src/core/tool-exposure.ts';
import { ToolIndex } from '../src/core/tool-index.ts';

const FAMILIES = ['repository', 'issue', 'pull_request', 'release', 'workflow', 'statistics', 'knowledge', 'document'];

export function syntheticCatalog(size = 120) {
  return Array.from({ length: size }, (_, index) => {
    const family = FAMILIES[index % FAMILIES.length];
    return {
      toolId: 'demo:tool_' + String(index).padStart(3, '0'),
      moduleId: 'demo',
      name: 'tool_' + family + '_' + index,
      description: 'Deterministic ' + family + ' capability number ' + index + ' for the synthetic benchmark',
      tags: [family],
    };
  });
}

export function syntheticTask() {
  return ['tool_workflow_4', 'tool_statistics_5', 'tool_knowledge_6'];
}

function bytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

/** One complex task needing three capabilities, per exposure mode. */
export function compareExposure(catalog, task, index, options = {}) {
  const hybridMax = options.hybridMax ?? 20;
  const searchLimit = options.searchLimit ?? 5;
  const rows = [];
  for (const [mode, maxTools] of [['full', undefined], ['hybrid', hybridMax], ['on-demand', undefined]]) {
    const exposure = selectExposedTools(catalog.map(tool => tool.toolId), { mode, maxTools });
    const exposed = new Set(exposure.exposed);
    let contextBytes = bytes(catalog.filter(tool => exposed.has(tool.toolId)));
    let interactions = 1; // initial tools/list
    for (const wanted of task) {
      const wantedId = catalog.find(tool => tool.name === wanted)?.toolId;
      if (wantedId !== undefined && exposed.has(wantedId)) { interactions += 1; continue; }
      const hits = index.search(wanted.split('_')[1], {
        limit: searchLimit, allowedToolIds: catalog.map(tool => tool.toolId),
      });
      contextBytes += bytes(hits);
      interactions += 2; // discovery + call
    }
    rows.push({ mode, exposed: exposure.exposed.length, contextBytes, interactions });
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const catalog = syntheticCatalog();
  const index = new ToolIndex().addAll(catalog);
  const rows = compareExposure(catalog, syntheticTask(), index);
  console.log(JSON.stringify({ catalog: catalog.length, task: syntheticTask().length, rows }, null, 2));
  for (const row of rows) {
    console.log(`${row.mode.padEnd(9)} exposed=${String(row.exposed).padStart(3)} contextBytes=${String(row.contextBytes).padStart(7)} interactions=${row.interactions}`);
  }
}
