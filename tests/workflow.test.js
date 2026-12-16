import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkflowDefinitionError, runWorkflow } from '../src/core/workflow.ts';

test('dependent steps run in order and receive inputs', async () => {
  const order = [];
  const result = await runWorkflow({
    steps: [
      { id: 'a', toolId: 'demo:a', arguments: {} },
      { id: 'b', toolId: 'demo:b', arguments: {}, dependsOn: ['a'] },
      { id: 'c', toolId: 'demo:c', arguments: {}, dependsOn: ['b'] },
    ],
  }, async (step, inputs) => {
    order.push(step.id);
    if (step.id === 'b') assert.deepEqual(inputs, { a: 'A' });
    return step.id.toUpperCase();
  });
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.steps.map(step => step.value), ['A', 'B', 'C']);
});

test('independent steps run in bounded parallel waves, deterministically', async () => {
  let concurrent = 0, peak = 0;
  const result = await runWorkflow({
    steps: Array.from({ length: 5 }, (_, index) => ({ id: 's' + index, toolId: 'demo:x', arguments: {} })),
    limits: { maxParallel: 2 },
  }, async () => {
    concurrent += 1; peak = Math.max(peak, concurrent);
    await new Promise(resolve => setTimeout(resolve, 5));
    concurrent -= 1;
    return 'v';
  });
  assert.equal(peak, 2, 'Parallelism never exceeds the declared bound');
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.steps.map(step => step.id), ['s0', 's1', 's2', 's3', 's4'], 'Results keep declaration order');
});

test('invalid, cyclic or oversized definitions are rejected', async () => {
  await assert.rejects(runWorkflow({ steps: [] }, async () => {}), WorkflowDefinitionError);
  await assert.rejects(runWorkflow({
    steps: [
      { id: 'a', toolId: 't', arguments: {}, dependsOn: ['b'] },
      { id: 'b', toolId: 't', arguments: {}, dependsOn: ['a'] },
    ],
  }, async () => {}), /cyclic_dependency/);
  await assert.rejects(runWorkflow({
    steps: [{ id: 'a', toolId: 't', arguments: {} }, { id: 'a', toolId: 't', arguments: {} }],
  }, async () => {}), /invalid_step/);
  await assert.rejects(runWorkflow({
    steps: Array.from({ length: 3 }, (_, index) => ({ id: 's' + index, toolId: 't', arguments: {} })),
    limits: { maxSteps: 2 },
  }, async () => {}), /invalid_steps/);
});

test('a failure stops the workflow and skips dependents', async () => {
  const result = await runWorkflow({
    steps: [
      { id: 'a', toolId: 'demo:a', arguments: {} },
      { id: 'b', toolId: 'demo:b', arguments: {}, dependsOn: ['a'] },
      { id: 'c', toolId: 'demo:c', arguments: {} },
    ],
  }, async step => {
    if (step.id === 'a') throw new Error('boom');
    return 'ok';
  });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.steps.map(step => [step.id, step.status]),
    [['a', 'failed'], ['b', 'skipped'], ['c', 'completed']]);
});

test('cancellation and deadlines end the workflow', async () => {
  const controller = new AbortController();
  controller.abort();
  const cancelled = await runWorkflow({ steps: [{ id: 'a', toolId: 't', arguments: {} }] },
    async () => 'x', { signal: controller.signal });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.steps[0].status, 'skipped');
  const timedOut = await runWorkflow({
    steps: [{ id: 'a', toolId: 't', arguments: {} }],
    limits: { timeoutMs: 5 },
  }, async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return 'x';
  });
  assert.equal(timedOut.status, 'cancelled', 'A step that outlives the deadline cannot mark the workflow complete');
});

test('step projections feed downstream steps and the final result', async () => {
  const result = await runWorkflow({
    steps: [
      { id: 'a', toolId: 'demo:a', arguments: {}, select: ['keep'] },
      { id: 'b', toolId: 'demo:b', arguments: {}, dependsOn: ['a'] },
    ],
  }, async (step, inputs) => {
    if (step.id === 'a') return { keep: 1, drop: 'SECRET' };
    return inputs;
  });
  assert.deepEqual(result.steps[0].value, { keep: 1 });
  assert.deepEqual(result.steps[1].value, { a: { keep: 1 } });
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  const invalid = await runWorkflow({ steps: [{ id: 'a', toolId: 't', arguments: {}, select: ['x'] }] }, async () => 'text');
  assert.equal(invalid.status, 'failed');
  assert.equal(invalid.steps[0].error, 'invalid_projection');
});

test('retained step values are bounded by output size', async () => {
  const result = await runWorkflow({
    steps: [{ id: 'a', toolId: 't', arguments: {} }, { id: 'b', toolId: 't', arguments: {}, dependsOn: ['a'] }],
    limits: { maxOutputBytes: 64 },
  }, async step => step.id === 'a' ? { data: 'x'.repeat(200) } : 'small');
  assert.equal(result.status, 'failed');
  assert.equal(result.steps[0].error, 'output_too_large');
  assert.equal(result.steps[1].status, 'skipped', 'Oversized output never reaches downstream steps');
  await assert.rejects(runWorkflow({ steps: [{ id: 'a', toolId: 't', arguments: {} }], limits: { maxOutputBytes: 0 } },
    async () => 'x'), /invalid_max_output_bytes/);
});

test('steps only see declared dependencies and no ambient authority', async () => {
  const seen = {};
  const toolIds = [];
  await runWorkflow({
    steps: [
      { id: 'a', toolId: 'demo:a', arguments: { secret: 'A' } },
      { id: 'b', toolId: 'demo:b', arguments: {} },
      { id: 'c', toolId: 'demo:c', arguments: {}, dependsOn: ['a'] },
    ],
  }, async (step, inputs) => {
    seen[step.id] = inputs;
    toolIds.push(step.toolId);
    return step.id;
  });
  assert.deepEqual(seen.a, {}, 'The first step receives nothing');
  assert.deepEqual(seen.b, {}, 'Undeclared step results are never exposed');
  assert.deepEqual(seen.c, { a: 'a' }, 'Only declared dependencies are exposed');
  assert.deepEqual(toolIds.sort(), ['demo:a', 'demo:b', 'demo:c'], 'Each step is a separate, declared executor call');
});

test('resource exhaustion is bounded, not fatal', async () => {
  let peak = 0, concurrent = 0;
  const result = await runWorkflow({
    steps: Array.from({ length: 20 }, (_, index) => ({ id: 's' + index, toolId: 'demo:x', arguments: {} })),
    limits: { maxParallel: 3, maxSteps: 20 },
  }, async () => {
    concurrent += 1; peak = Math.max(peak, concurrent);
    await new Promise(resolve => setTimeout(resolve, 1));
    concurrent -= 1;
    return 'ok';
  });
  assert.equal(peak, 3);
  assert.equal(result.status, 'completed');
  assert.equal(result.steps.length, 20);
});

test('each sub-tool call is authorized independently', async () => {
  const decisions = [];
  const result = await runWorkflow({
    steps: [
      { id: 'a', toolId: 'demo:a', arguments: {} },
      { id: 'b', toolId: 'demo:b', arguments: {}, dependsOn: ['a'] },
      { id: 'c', toolId: 'demo:c', arguments: {} },
    ],
  }, async step => step.id, {
    authorize: async (step, inputs) => {
      decisions.push([step.id, inputs]);
      return step.id !== 'b';
    },
  });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.steps.map(step => [step.id, step.status]),
    [['a', 'completed'], ['b', 'denied'], ['c', 'completed']]);
  assert.deepEqual(decisions.find(([id]) => id === 'b')[1], { a: 'a' }, 'Authorization sees declared inputs');
  const throwing = await runWorkflow({ steps: [{ id: 'a', toolId: 't', arguments: {} }] }, async () => 'x', {
    authorize: () => { throw new Error('nope'); },
  });
  assert.equal(throwing.steps[0].error, 'authorization_failed');
});

test('aggregates are deterministic combinations of step results', async () => {
  const definition = mode => ({
    steps: [
      { id: 'a', toolId: 't', arguments: {} },
      { id: 'b', toolId: 't', arguments: {} },
    ],
    aggregate: { mode, sources: ['b', 'a'] },
  });
  const execute = async step => step.id === 'a' ? 2 : 3;
  assert.deepEqual((await runWorkflow(definition('array'), execute)).aggregate, [3, 2]);
  assert.deepEqual((await runWorkflow(definition('object'), execute)).aggregate, { b: 3, a: 2 });
  assert.equal((await runWorkflow(definition('sum'), execute)).aggregate, 5);
  assert.equal((await runWorkflow(definition('count'), execute)).aggregate, 2);
  await assert.rejects(runWorkflow({
    steps: [{ id: 'a', toolId: 't', arguments: {} }],
    aggregate: { mode: 'sum', sources: ['missing'] },
  }, execute), /unknown_aggregate_source/);
});
