import test from 'node:test';
import assert from 'node:assert/strict';
import { DESIGN_TARGETS, DEFAULT_RESOURCE_BUDGET, admitsWork, evaluateBudget } from '../src/core/resource-budget.ts';
import { ToolIndex } from '../src/core/tool-index.ts';
import { validateArguments } from '../src/core/schema.ts';
import { runWorkflow } from '../src/core/workflow.ts';

function p95(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
}

async function measure(operation, samples = 50) {
  // Warm up the JIT so cold-start samples do not dominate the p95 on shared runners.
  for (let index = 0; index < 5; index += 1) await operation();
  const durations = [];
  for (let index = 0; index < samples; index += 1) {
    // The design target is a CPU budget, so measure consumed CPU time instead of
    // wall-clock time: shared runners execute test files in parallel and a single
    // wall-clock sample then mostly reflects scheduler contention. Each sample
    // runs enough iterations to reach a readable CPU delta, which also keeps the
    // reading meaningful on platforms whose CPU clock ticks coarsely.
    const started = process.cpuUsage();
    let iterations = 0;
    let used;
    do {
      await operation();
      iterations += 1;
      used = process.cpuUsage(started);
    } while (used.user + used.system < 20000);
    durations.push((used.user + used.system) / 1000 / iterations);
  }
  return p95(durations);
}

const catalog = Array.from({ length: 300 }, (_, index) => ({
  toolId: 'demo:tool_' + index, moduleId: 'demo', name: 'tool_' + index,
  description: 'capability ' + index, tags: ['family' + (index % 7)], parameters: ['owner'],
}));
const index = new ToolIndex().addAll(catalog);
const schema = {
  type: 'object',
  properties: { name: { type: 'string', minLength: 2 }, count: { type: 'integer', minimum: 1 } },
  required: ['name'], additionalProperties: false,
};

test('design targets stay below the platform hard limits', () => {
  assert.ok(DESIGN_TARGETS.httpCpuP95Ms < DEFAULT_RESOURCE_BUDGET.httpCpuMsPerRequest);
  assert.ok(DESIGN_TARGETS.memoryPeakMb < DEFAULT_RESOURCE_BUDGET.memoryMb);
  assert.ok(DESIGN_TARGETS.subrequests < DEFAULT_RESOURCE_BUDGET.subrequestsPerRequest);
  const readings = evaluateBudget();
  assert.equal(readings.workersRequestsPerDay.level, 'normal');
  assert.equal(admitsWork(evaluateBudget({ workersRequestsPerDay: 95000 }), 'background'), false);
  assert.equal(admitsWork(evaluateBudget({ workersRequestsPerDay: 95000 }), 'control'), true);
});

test('measured engine operations stay inside the CPU design target', async () => {
  const search = await measure(() => index.search('capability family3', { limit: 20 }));
  const validation = await measure(() => validateArguments(schema, { name: 'ok', count: 2 }));
  const workflow = await measure(() => runWorkflow({
    steps: Array.from({ length: 20 }, (_, step) => ({ id: 's' + step, toolId: 'demo:x', arguments: {} })),
  }, async () => 'ok'), 10);
  for (const [name, value] of [['tool search', search], ['schema validation', validation], ['workflow', workflow]]) {
    assert.ok(value < DESIGN_TARGETS.httpCpuP95Ms, `${name} p95 ${value.toFixed(3)}ms exceeds ${DESIGN_TARGETS.httpCpuP95Ms}ms`);
  }
});
