import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRunnerResources } from '../src/admin-runners.ts';

test('runner resources are summarized deterministically', () => {
  const rows = summarizeRunnerResources([
    { runnerId: 'runner_b', displayName: 'B', availability: 'available', activeConcurrency: 1, maxConcurrency: 2, capabilities: ['coding.patch', 'stats.compute'] },
    { runnerId: 'runner_a', displayName: 'A', availability: 'unavailable', activeConcurrency: 0, maxConcurrency: 1, capabilities: ['coding.patch'] },
  ], new Map([['runner_b', 2]]));
  assert.deepEqual(rows.map(row => row.runnerId), ['runner_a', 'runner_b']);
  assert.equal(rows[1].activeLeases, 2);
  assert.equal(rows[0].activeLeases, 0);
  assert.deepEqual(rows[1].capabilities, ['coding.patch', 'stats.compute']);
});
