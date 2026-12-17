/* Retrieval accuracy and context consumption for tool search.
   Deterministic synthetic catalog and labeled queries; no external data.
   Run: node --experimental-strip-types benchmarks/tool-search-accuracy.mjs */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { ToolIndex } from '../src/core/tool-index.ts';
import { syntheticCatalog } from './tool-exposure.mjs';

const QUERIES = [
  { query: 'repository', family: 'repository' },
  { query: '仓库', family: 'repository' },
  { query: 'issue', family: 'issue' },
  { query: '问题', family: 'issue' },
  { query: 'pull request', family: 'pull_request' },
  { query: 'release', family: 'release' },
  { query: 'workflow', family: 'workflow' },
  { query: 'statistics', family: 'statistics' },
  { query: '统计', family: 'statistics' },
  { query: 'knowledge', family: 'knowledge' },
  { query: 'document', family: 'document' },
];

function bytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

export function runAccuracyBenchmark(catalogSize = 120, k = 5) {
  const catalog = syntheticCatalog(catalogSize);
  const index = new ToolIndex().addAll(catalog);
  const expectedFor = family => new Set(catalog.filter(tool => tool.tags.includes(family)).map(tool => tool.toolId));
  let precisionSum = 0, recallSum = 0, reciprocalSum = 0, hitsAt1 = 0;
  const rows = [];
  for (const { query, family } of QUERIES) {
    const expected = expectedFor(family);
    const hits = index.search(query, { limit: k, allowedToolIds: catalog.map(tool => tool.toolId) });
    const retrieved = hits.map(hit => hit.tool.toolId);
    const relevant = retrieved.filter(id => expected.has(id)).length;
    const precision = retrieved.length === 0 ? 0 : relevant / retrieved.length;
    const recall = relevant / expected.size;
    const first = retrieved.findIndex(id => expected.has(id));
    const reciprocal = first === -1 ? 0 : 1 / (first + 1);
    if (first === 0) hitsAt1 += 1;
    precisionSum += precision; recallSum += recall; reciprocalSum += reciprocal;
    rows.push({ query, family, expected: expected.size, retrieved: retrieved.length, relevant,
      precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), reciprocalRank: Number(reciprocal.toFixed(4)) });
  }
  const top5 = index.search(QUERIES.map(entry => entry.query).join(' '), { limit: k, allowedToolIds: catalog.map(tool => tool.toolId) });
  return {
    catalogSize: catalog.length,
    queries: QUERIES.length,
    k,
    metrics: {
      meanPrecision: Number((precisionSum / QUERIES.length).toFixed(4)),
      meanRecall: Number((recallSum / QUERIES.length).toFixed(4)),
      hitRateAt1: Number((hitsAt1 / QUERIES.length).toFixed(4)),
      mrr: Number((reciprocalSum / QUERIES.length).toFixed(4)),
    },
    contextBytes: { fullCatalog: bytes(catalog), topK: bytes(top5.map(hit => hit.tool)) },
    rows,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report = runAccuracyBenchmark();
  console.log(JSON.stringify(report.metrics, null, 2));
  console.log(`context: full=${report.contextBytes.fullCatalog}B top${report.k}=${report.contextBytes.topK}B`);
  for (const row of report.rows) console.log(`${row.query.padEnd(14)} P=${row.precision} R=${row.recall} RR=${row.reciprocalRank}`);
}
