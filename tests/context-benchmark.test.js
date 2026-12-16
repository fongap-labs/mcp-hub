import test from 'node:test';
import assert from 'node:assert/strict';
import { compareExposure, syntheticCatalog, syntheticTask } from '../benchmarks/tool-exposure.mjs';
import { ToolIndex } from '../src/core/tool-index.ts';

test('exposure modes trade context against discovery interactions', () => {
  const catalog = syntheticCatalog();
  const index = new ToolIndex().addAll(catalog);
  const rows = compareExposure(catalog, syntheticTask(), index);
  const byMode = Object.fromEntries(rows.map(row => [row.mode, row]));
  assert.ok(byMode.full.contextBytes > byMode.hybrid.contextBytes);
  assert.ok(byMode.hybrid.contextBytes > byMode['on-demand'].contextBytes);
  assert.equal(byMode.full.interactions, byMode.hybrid.interactions);
  assert.ok(byMode['on-demand'].interactions > byMode.full.interactions,
    'On-demand saves context by paying discovery round-trips');
  // Fixed synthetic dataset: the baseline is reproducible byte-for-byte.
  // Updating it requires a deliberate baseline change, never a silent edit.
  assert.deepEqual(rows, [
    { mode: 'full', exposed: 120, contextBytes: 21726, interactions: 4 },
    { mode: 'hybrid', exposed: 20, contextBytes: 3597, interactions: 4 },
    { mode: 'on-demand', exposed: 0, contextBytes: 3014, interactions: 7 },
  ]);
});
