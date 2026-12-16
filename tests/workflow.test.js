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
