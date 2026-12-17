import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDirectAdapter } from '../runtime/benchmark/adapters/direct.ts';
import { createCliAdapter, sanitizeEnvironment } from '../runtime/benchmark/adapters/cli.ts';
import { createHttpAdapter } from '../runtime/benchmark/adapters/http.ts';
import { runScenario } from '../runtime/benchmark/core/runner.ts';
import { loadFixtureScenarios } from '../runtime/benchmark/fixtures/loader.ts';
import { fixtureHandlers } from '../runtime/benchmark/fixtures/tools.ts';
import { collectScenarioMetrics } from '../runtime/benchmark/metrics/collector.ts';
import { compareBaseline, createBaselineRecord } from '../runtime/benchmark/comparison/compare.ts';

const directory = fileURLToPath(new URL('../runtime/benchmark/fixtures/scenarios', import.meta.url));
const executable = () => loadFixtureScenarios(directory).filter(scenario => scenario.requirements.length === 0);
const direct = (handlers = fixtureHandlers) => createDirectAdapter({ handlers });

test('01/02: model-free environment construction and zero external model requests', async () => {
  const sanitized = sanitizeEnvironment(process.env);
  for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY']) {
    assert.equal(sanitized[key], undefined, 'Credential variables never reach a model-free run: ' + key);
  }
  assert.throws(() => createHttpAdapter({ baseUrl: 'https://api.openai.com' }), /loopback_only/);
  for (const scenario of executable()) {
    const result = await runScenario(scenario, direct());
    assert.equal(result.status, 'Passed', scenario.id);
  }
});

test('03: fixed inputs repeat identically', async () => {
  for (const scenario of executable()) {
    const first = await runScenario(scenario, direct());
    const second = await runScenario(scenario, direct());
    const verdicts = run => run.results.map(repeat => repeat.verdicts.map(verdict => [verdict.passed, verdict.detail]));
    assert.deepEqual(verdicts(first), verdicts(second), scenario.id);
  }
});

test('04-07: injected errors, delays and environment drift are classified correctly', async () => {
  const scenario = executable().find(entry => entry.id === 'core.mean');
  const baselineRun = await runScenario(scenario, direct());
  assert.equal(baselineRun.status, 'Passed');
  const baseline = createBaselineRecord(baselineRun, collectScenarioMetrics(baselineRun), 'direct');

  // 04: a functional error is a functional regression.
  const broken = await runScenario(scenario, direct({ ...fixtureHandlers, 'math.mean': () => 42 }));
  assert.equal(broken.status, 'Failed');
  assert.equal(compareBaseline(createBaselineRecord(broken, collectScenarioMetrics(broken), 'direct'), baseline).functional,
    'Regressed');

  // 05: an injected delay is a performance regression.
  const slowRun = { ...baselineRun, results: baselineRun.results.map(repeat => ({ ...repeat, durationMs: repeat.durationMs + 500 })) };
  assert.equal(compareBaseline(createBaselineRecord(slowRun, collectScenarioMetrics(slowRun), 'direct'), baseline).performance,
    'Regressed');

  // 06: fixing the error restores the verdict.
  const fixed = await runScenario(scenario, direct());
  assert.equal(compareBaseline(createBaselineRecord(fixed, collectScenarioMetrics(fixed), 'direct'), baseline).functional,
    'Unchanged');

  // 07: a different environment is incomparable, not ranked.
  const drifted = { ...baseline, environment: 'node-v20.0.0 linux-x64' };
  const report = compareBaseline(drifted, baseline);
  assert.equal(report.functional, 'Incomparable');
  assert.ok(report.reasons.includes('environment_mismatch'));
});

test('09: two adapters run the same scenario with the same verdict', async () => {
  const scenario = {
    ...executable()[0],
    fixtures: {}, repeats: 1, cleanup: 'remove',
    steps: [{ action: 'run', arguments: {} }],
    assertions: [{ type: 'contains', value: '2.5' }],
  };
  const viaDirect = await runScenario(scenario, direct({ run: () => '2.5' }));
  const viaCli = await runScenario(scenario, createCliAdapter({ command: ['node', '-e', "console.log('2.5')"] }));
  assert.equal(viaDirect.status, 'Passed');
  assert.equal(viaCli.status, 'Passed');
});

test('10: failed runs can be retained and are then cleaned explicitly', async () => {
  const scenario = {
    ...executable()[0],
    assertions: [{ type: 'equals', value: { impossible: true } }],
    repeats: 1, cleanup: 'retain-on-failure',
  };
  const failed = await runScenario(scenario, direct());
  assert.equal(failed.status, 'Failed');
  const retained = failed.results[0].retainedWorkspace;
  assert.ok(retained && existsSync(retained), 'A retained workspace exists for inspection');
  rmSync(retained, { recursive: true, force: true });
  assert.equal(existsSync(retained), false, 'Explicit cleanup removes it');
});
