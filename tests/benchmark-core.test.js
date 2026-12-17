import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BenchmarkDefinitionError, parseScenario, validateScenario } from '../runtime/benchmark/scenarios/schema.ts';
import { createDirectAdapter } from '../runtime/benchmark/adapters/direct.ts';
import { environmentFingerprint, runScenario } from '../runtime/benchmark/core/runner.ts';
import { passAtK, passPowerK, percentile, summarizeSamples } from '../runtime/benchmark/metrics/index.ts';

const scenario = (overrides = {}) => ({
  schemaVersion: 1,
  id: 'direct.echo',
  version: '1.0.0',
  category: 'core',
  requirements: [],
  input: { task: 'echo a value' },
  fixtures: { 'input/data.txt': 'hello' },
  steps: [{ action: 'echo', arguments: { value: 'hello' } }],
  assertions: [
    { type: 'equals', value: { echoed: 'hello' } },
    { type: 'contains', value: 'hello' },
    { type: 'file_exists', path: 'input/data.txt' },
    { type: 'tool_execution_count', path: 'echo', expected: 1 },
    { type: 'external_model_requests', expected: 0 },
    { type: 'task_status', expected: 'completed' },
  ],
  seed: 7,
  repeats: 2,
  timeoutMs: 5000,
  budget: { maxToolCalls: 3, maxExternalModelRequests: 0 },
  cleanup: 'remove',
  ...overrides,
});

const handlers = {
  echo: async step => ({ echoed: step.arguments.value }),
  write: async (step, context) => {
    const target = join(context.workspace, step.arguments.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, step.arguments.content);
    return { written: step.arguments.path };
  },
  hang: () => new Promise(() => {}),
};

test('scenarios are validated strictly and versioned', () => {
  assert.equal(validateScenario(scenario()).valid, true);
  for (const invalid of [
    scenario({ unknownField: true }),
    scenario({ id: 'Bad ID' }),
    scenario({ repeats: 0 }),
    scenario({ assertions: [{ type: 'always_true' }] }),
    scenario({ fixtures: { '../escape.txt': 'x' } }),
    scenario({ steps: [] }),
    scenario({ timeoutMs: 0 }),
  ]) {
    assert.equal(validateScenario(invalid).valid, false, JSON.stringify(invalid).slice(0, 80));
  }
  assert.throws(() => parseScenario('{not json'), BenchmarkDefinitionError);
  assert.equal(parseScenario(JSON.stringify(scenario())).id, 'direct.echo');
});

test('direct mode runs without an agent, harness, model or key', async () => {
  const adapter = createDirectAdapter({ handlers });
  assert.deepEqual(await adapter.discoverCapabilities(), { id: 'direct', modes: ['direct'], features: ['functions', 'filesystem', 'fixtures'] });
  const result = await runScenario(scenario(), adapter);
  assert.equal(result.status, 'Passed');
  assert.equal(result.repeats, 2);
  assert.equal(result.results.length, 2);
  assert.ok(result.results.every(repeat => repeat.verdicts.every(verdict => verdict.passed)));
  assert.match(result.environment, /^node-v\d+\.\d+\.\d+ \S+-(?:x64|arm64)$/);
  assert.equal(result.environment, environmentFingerprint());
});

test('files written by a handler are collected and verified', async () => {
  const adapter = createDirectAdapter({ handlers });
  const result = await runScenario(scenario({
    steps: [{ action: 'write', arguments: { path: 'out/result.txt', content: 'done' } }],
    assertions: [{ type: 'file_exists', path: 'out/result.txt' }, { type: 'tool_execution_count', path: 'write', expected: 1 }],
    repeats: 1,
  }), adapter);
  assert.equal(result.status, 'Passed');
});

test('a failed assertion fails the run and can retain the workspace', async () => {
  const adapter = createDirectAdapter({ handlers });
  const result = await runScenario(scenario({
    assertions: [{ type: 'equals', value: { echoed: 'different' } }],
    repeats: 1,
    cleanup: 'retain-on-failure',
  }), adapter);
  assert.equal(result.status, 'Failed');
  assert.equal(result.results[0].verdicts[0].passed, false);
  const retained = result.results[0].retainedWorkspace;
  assert.ok(retained);
  rmSync(retained, { recursive: true, force: true });
});

test('timeouts, unknown actions and budgets are reported honestly', async () => {
  const adapter = createDirectAdapter({ handlers });
  const timedOut = await runScenario(scenario({
    steps: [{ action: 'hang' }], assertions: [{ type: 'task_status', expected: 'completed' }],
    timeoutMs: 10, repeats: 1,
  }), adapter);
  assert.equal(timedOut.status, 'Timeout');
  const unknown = await runScenario(scenario({ steps: [{ action: 'missing' }], repeats: 1 }), adapter);
  assert.equal(unknown.status, 'InfrastructureError');
  assert.match(unknown.results[0].error, /unknown_action/);
  await assert.rejects(runScenario(scenario({ budget: { maxToolCalls: 0, maxExternalModelRequests: 0 } }), adapter),
    /exceeds its tool call budget/);
  const unsupported = await runScenario(scenario({ repeats: 1 }), adapter, { mode: 'native' });
  assert.equal(unsupported.status, 'Unsupported');
});

test('metrics never invent numbers from empty samples', () => {
  assert.equal(percentile([], 50), null);
  assert.equal(summarizeSamples([]), null);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  assert.deepEqual(summarizeSamples([4, 1, 3, 2]), { count: 4, min: 1, p50: 2, p95: 4, p99: 4, max: 4 });
  assert.ok(Math.abs(passAtK(2, 4, 2) - (1 - 1 / 6)) < 1e-12);
  assert.ok(Math.abs(passPowerK(2, 4, 2) - 1 / 6) < 1e-12);
  assert.equal(passAtK(4, 4, 2), 1);
  assert.equal(passPowerK(1, 4, 2), 0);
  assert.throws(() => passAtK(1, 4, 5), /invalid_k/);
});
