import test from 'node:test';
import assert from 'node:assert/strict';
import { isToolExposureMode, selectExposedTools } from '../src/core/tool-exposure.ts';

const tools = ['b:tool', 'a:tool', 'c:tool', 'a:tool'];

test('full exposes every authorized tool once, deterministically', () => {
  const result = selectExposedTools(tools, { mode: 'full' });
  assert.deepEqual(result.exposed, ['a:tool', 'b:tool', 'c:tool']);
  assert.equal(result.hiddenCount, 0);
});

test('on-demand hides everything for discovery-based clients', () => {
  const result = selectExposedTools(tools, { mode: 'on-demand' });
  assert.deepEqual(result.exposed, []);
  assert.equal(result.hiddenCount, 3);
});

test('hybrid exposes a bounded deterministic subset', () => {
  const result = selectExposedTools(tools, { mode: 'hybrid', maxTools: 2 });
  assert.deepEqual(result.exposed, ['a:tool', 'b:tool']);
  assert.equal(result.hiddenCount, 1);
  assert.deepEqual(selectExposedTools(tools, { mode: 'hybrid', maxTools: 10 }).exposed,
    ['a:tool', 'b:tool', 'c:tool']);
});

test('invalid modes and bounds fail closed', () => {
  assert.equal(isToolExposureMode('hybrid'), true);
  assert.equal(isToolExposureMode('everything'), false);
  assert.throws(() => selectExposedTools(tools, { mode: 'everything' }), /invalid_exposure_mode/);
  assert.throws(() => selectExposedTools(tools, { mode: 'hybrid', maxTools: 0 }), /invalid_max_tools/);
  assert.throws(() => selectExposedTools(tools, { mode: 'hybrid', maxTools: 101 }), /invalid_max_tools/);
});
