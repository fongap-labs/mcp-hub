import test from 'node:test';
import assert from 'node:assert/strict';
import { runAccuracyBenchmark } from '../benchmarks/tool-search-accuracy.mjs';

test('tool search keeps retrieval accurate while shrinking context', () => {
  const report = runAccuracyBenchmark();
  assert.equal(report.catalogSize, 120);
  assert.equal(report.queries, 11);
  assert.equal(report.metrics.hitRateAt1, 1, 'Every labeled query finds a relevant tool first');
  assert.equal(report.metrics.mrr, 1);
  assert.equal(report.metrics.meanPrecision, 1);
  assert.ok(report.metrics.meanRecall > 0.3);
  assert.ok(report.contextBytes.topK < report.contextBytes.fullCatalog / 10,
    'Top-k context is an order of magnitude smaller than the full catalog');
  // Fixed dataset: changing these numbers requires a deliberate baseline update.
  assert.deepEqual(report.metrics, { meanPrecision: 1, meanRecall: 0.3333, hitRateAt1: 1, mrr: 1 });
  assert.deepEqual(report.contextBytes, { fullCatalog: 21726, topK: 922 });
});
