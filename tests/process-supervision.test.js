import test from 'node:test';
import assert from 'node:assert/strict';
import { RestartPolicy, terminateProcessTree } from '../runtime/self-hosted/process-supervision.ts';

test('restarts are bounded with exponential backoff inside a window', () => {
  const policy = new RestartPolicy({ maxRestarts: 3, windowMs: 1000, baseDelayMs: 100, maxDelayMs: 400 });
  assert.deepEqual(policy.recordCrash(0), { action: 'restart', delayMs: 100 });
  assert.deepEqual(policy.recordCrash(10), { action: 'restart', delayMs: 200 });
  assert.deepEqual(policy.recordCrash(20), { action: 'restart', delayMs: 400 });
  assert.deepEqual(policy.recordCrash(30), { action: 'give_up', delayMs: 0 });
  assert.equal(policy.restartsInWindow(40), 3);
  assert.equal(policy.restartsInWindow(2000), 0, 'Old crashes leave the window');
  assert.deepEqual(policy.recordCrash(2001), { action: 'restart', delayMs: 100 });
  policy.recordSuccess();
  assert.equal(policy.restartsInWindow(2002), 0);
});

test('windows terminates the process tree with taskkill', async () => {
  const calls = [];
  assert.equal(await terminateProcessTree(42, {
    platform: 'win32', runTaskkill: async pid => { calls.push(pid); },
  }), 'terminated');
  assert.deepEqual(calls, [42]);
  const gone = await terminateProcessTree(42, {
    platform: 'win32',
    runTaskkill: async () => { throw new Error('taskkill failed'); },
    kill: () => { const error = new Error('gone'); error.code = 'ESRCH'; throw error; },
  });
  assert.equal(gone, 'already_gone');
});

test('posix escalates from TERM to KILL for the process group', async () => {
  const signals = [];
  let alive = true;
  const kill = (pid, signal) => {
    signals.push([pid, signal]);
    if (signal === 0) {
      if (!alive) { const error = new Error('gone'); error.code = 'ESRCH'; throw error; }
      return true;
    }
    if (signal === 'SIGKILL') alive = false;
    return true;
  };
  assert.equal(await terminateProcessTree(7, { platform: 'linux', kill, graceMs: 5, wait: async () => {} }), 'forced');
  assert.deepEqual(signals.slice(-3), [[-7, 'SIGTERM'], [-7, 0], [-7, 'SIGKILL']]);

  const terminated = await terminateProcessTree(7, {
    platform: 'linux',
    kill: (pid, signal) => {
      if (signal === 0) { const error = new Error('gone'); error.code = 'ESRCH'; throw error; }
      return true;
    },
    wait: async () => {},
  });
  assert.equal(terminated, 'already_gone');
  await assert.rejects(terminateProcessTree(0), /invalid_pid/);
});
