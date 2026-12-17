import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateRuns, collectScenarioMetrics } from '../runtime/benchmark/metrics/collector.ts';
import { compareBaseline, createBaselineRecord } from '../runtime/benchmark/comparison/compare.ts';

const run = (overrides = {}) => ({
  scenarioId: 'core.mean',
  scenarioVersion: '1.0.0',
  mode: 'direct',
  repeats: 4,
  status: 'Failed',
  environment: 'node-v26.13.0 win32-x64',
  startedAt: 0,
  finishedAt: 100,
  results: [
    { repeat: 1, status: 'Passed', durationMs: 10, verdicts: [] },
    { repeat: 2, status: 'Failed', durationMs: 12, verdicts: [] },
    { repeat: 3, status: 'Failed', durationMs: 14, verdicts: [] },
    { repeat: 4, status: 'Passed', durationMs: 16, verdicts: [] },
  ],
  ...overrides,
});

const baseline = (overrides = {}) => ({
  scenarioId: 'core.mean', scenarioVersion: '1.0.0', adapterId: 'direct',
  environment: 'node-v26.13.0 win32-x64',
  metrics: { passRate: 0.5, p95DurationMs: 16 }, samples: 4, ...overrides,
});

test('metrics aggregate real samples and mark unmeasured ones unavailable', () => {
  const metrics = collectScenarioMetrics(run());
  assert.equal(metrics.runs, 4);
  assert.equal(metrics.passed, 2);
  assert.equal(metrics.passRate, 0.5);
  assert.equal(metrics.firstPass, true);
  assert.equal(metrics.durations.count, 4);
  assert.equal(metrics.durations.p50, 12);
  assert.equal(metrics.durations.p95, 16);
  assert.ok(Math.abs(metrics.passAtK.k2 - (1 - 1 / 6)) < 1e-12);
  assert.ok(Math.abs(metrics.passPowerK.k2 - 1 / 6) < 1e-12);
  assert.deepEqual(metrics.unavailable, ['tokenCount', 'cost', 'cpuMs', 'memoryMb']);
  const empty = collectScenarioMetrics(run({ results: [] }));
  assert.equal(empty.runs, 0);
  assert.equal(empty.durations, null, 'No samples means unavailable, not zero');
  const aggregate = aggregateRuns([run(), run({ scenarioId: 'core.other' })]);
  assert.equal(aggregate.scenarios.length, 2);
  assert.equal(aggregate.totals.runs, 8);
  assert.equal(aggregate.totals.passRate, 0.5);
});

test('a baseline record carries version, adapter and environment fingerprints', () => {
  const metrics = collectScenarioMetrics(run());
  const record = createBaselineRecord(run(), metrics, 'direct');
  assert.equal(record.scenarioId, 'core.mean');
  assert.equal(record.metrics.p95DurationMs, 16);
  assert.equal(record.samples, 4);
  assert.throws(() => createBaselineRecord(run({ scenarioId: 'x' }), metrics, 'direct'), /baseline_run_metrics_mismatch/);
});

test('functional and performance verdicts are independent', () => {
  assert.deepEqual(compareBaseline(baseline(), baseline()).functional, 'Unchanged');
  const regressed = compareBaseline(baseline({ metrics: { passRate: 0.25, p95DurationMs: 16 } }), baseline());
  assert.equal(regressed.functional, 'Regressed');
  assert.ok(regressed.reasons.includes('functional_regression'));
  assert.equal(compareBaseline(baseline({ metrics: { passRate: 0.75, p95DurationMs: 16 } }), baseline()).functional, 'Improved');

  const faster = compareBaseline(baseline({ metrics: { passRate: 0.5, p95DurationMs: 10 } }), baseline());
  assert.equal(faster.performance, 'Improved');
  const slower = compareBaseline(baseline({ metrics: { passRate: 0.5, p95DurationMs: 30 } }), baseline());
  assert.equal(slower.performance, 'Regressed');
  assert.ok(slower.reasons.includes('performance_regression'));
  assert.equal(compareBaseline(baseline({ metrics: { passRate: 0.5, p95DurationMs: 18 } }), baseline()).performance,
    'Unchanged', 'Changes below the absolute threshold are not significant');
  assert.equal(compareBaseline(baseline({ metrics: { passRate: 0.5, p95DurationMs: 30 } }), baseline(),
    { durationAbsoluteMs: 20 }).performance, 'Unchanged');

  // A performance win never masks a functional regression.
  const mixed = compareBaseline(baseline({ metrics: { passRate: 0.25, p95DurationMs: 5 } }), baseline());
  assert.equal(mixed.functional, 'Regressed');
  assert.equal(mixed.performance, 'Improved');
});

test('incomparable environments and thin samples are not ranked', () => {
  const environment = compareBaseline(baseline({ environment: 'node-v20.0.0 linux-x64' }), baseline());
  assert.deepEqual([environment.functional, environment.performance], ['Incomparable', 'Incomparable']);
  assert.ok(environment.reasons.includes('environment_mismatch'));
  const version = compareBaseline(baseline({ scenarioVersion: '2.0.0' }), baseline());
  assert.equal(version.functional, 'Incomparable');
  assert.ok(version.reasons.includes('scenario_version_mismatch'));
  const thin = compareBaseline(baseline({ samples: 1 }), baseline({ samples: 1 }));
  assert.deepEqual([thin.functional, thin.performance], ['Inconclusive', 'Inconclusive']);
  assert.ok(thin.reasons.includes('insufficient_samples'));
  const noDuration = compareBaseline(baseline({ metrics: { passRate: 0.5, p95DurationMs: null } }), baseline());
  assert.equal(noDuration.performance, 'Inconclusive');
});
