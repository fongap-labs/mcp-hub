import test from 'node:test';
import assert from 'node:assert/strict';
import { NodeHealthMonitor } from '../src/core/node-health.ts';

test('consecutive failures isolate, consecutive successes recover', () => {
  const monitor = new NodeHealthMonitor({ failureThreshold: 2, recoveryThreshold: 2, now: () => 10 });
  monitor.register('node-a');
  assert.equal(monitor.acceptsWork('node-a'), true);
  monitor.recordFailure('node-a');
  assert.equal(monitor.acceptsWork('node-a'), true);
  monitor.recordFailure('node-a');
  assert.equal(monitor.acceptsWork('node-a'), false, 'Isolated after the threshold');
  monitor.recordSuccess('node-a');
  assert.equal(monitor.acceptsWork('node-a'), false, 'One success is not enough');
  monitor.recordSuccess('node-a');
  assert.equal(monitor.acceptsWork('node-a'), true, 'Recovered after the recovery threshold');
});

test('controlled drain and offline stop new work without losing health', () => {
  const monitor = new NodeHealthMonitor({ now: () => 5 });
  monitor.register('node-a');
  monitor.drain('node-a');
  assert.equal(monitor.acceptsWork('node-a'), false);
  assert.equal(monitor.snapshot()[0].state, 'draining');
  monitor.resume('node-a');
  assert.equal(monitor.acceptsWork('node-a'), true);
  monitor.markOffline('node-a');
  assert.equal(monitor.acceptsWork('node-a'), false);
  assert.equal(monitor.snapshot()[0].state, 'offline');
  monitor.markOnline('node-a');
  assert.equal(monitor.acceptsWork('node-a'), true);
});

test('records are deterministic and invalid inputs fail closed', () => {
  const monitor = new NodeHealthMonitor({ now: () => 7 });
  monitor.register('node-b');
  monitor.register('node-a');
  assert.deepEqual(monitor.snapshot().map(record => record.nodeId), ['node-a', 'node-b']);
  assert.equal(monitor.snapshot()[0].lastCheckedAt, 7);
  assert.ok(Object.isFrozen(monitor.snapshot()[0]));
  assert.throws(() => monitor.register('node-a'), /duplicate_node/);
  assert.throws(() => monitor.register(''), /invalid_node_id/);
  assert.throws(() => monitor.recordFailure('missing'), /unknown_node/);
  assert.throws(() => new NodeHealthMonitor({ failureThreshold: 0 }), /invalid_failure_threshold/);
});
