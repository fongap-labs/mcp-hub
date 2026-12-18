import test from 'node:test';
import assert from 'node:assert/strict';
import { RestartPolicy, terminateProcessTree } from '../runtime/self-hosted/process-supervision.ts';
import { LocalProcessSupervisor } from '../runtime/self-hosted/local-supervisor.ts';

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
    kill: (_pid, signal) => {
      if (signal === 0) { const error = new Error('gone'); error.code = 'ESRCH'; throw error; }
      return true;
    },
    wait: async () => {},
  });
  assert.equal(terminated, 'already_gone');
  await assert.rejects(terminateProcessTree(0), /invalid_pid/);
});

test('the supervisor restarts crashes with backoff and gives up eventually', async () => {
  const children = [];
  const waits = [];
  const events = [];
  const makeChild = pid => {
    let crash;
    const exited = new Promise(resolve => { crash = resolve; });
    const entry = { pid, exited, crash };
    children.push(entry);
    return entry;
  };
  const supervisor = new LocalProcessSupervisor({
    definition: { command: ['node', 'a.mjs'] },
    startChild: () => makeChild(children.length + 1),
    terminate: async () => 'terminated',
    wait: async ms => { waits.push(ms); },
    now: () => 0,
    policy: new RestartPolicy({ maxRestarts: 2, windowMs: 1000, baseDelayMs: 50, maxDelayMs: 200 }),
    onEvent: event => events.push(event),
  });
  await supervisor.start();
  children[0].crash(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(waits, [50]);
  assert.equal(supervisor.state(), 'running');
  children[1].crash(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(waits, [50, 100]);
  children[2].crash(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(supervisor.state(), 'failed');
  assert.equal(supervisor.restarts(), 2);
  assert.ok(events.some(event => event.type === 'gave_up'));
});

test('reconfigure terminates the tree and starts the new definition', async () => {
  const terminated = [];
  const definitions = [];
  const supervisor = new LocalProcessSupervisor({
    definition: { command: ['node', 'a.mjs'] },
    startChild: definition => {
      definitions.push(definition.command.join(' '));
      return { pid: 10 + definitions.length, exited: new Promise(() => {}) };
    },
    terminate: async pid => { terminated.push(pid); return 'terminated'; },
    wait: async () => {},
  });
  await supervisor.start();
  await supervisor.reconfigure({ command: ['node', 'b.mjs'] });
  assert.deepEqual(terminated, [11]);
  assert.deepEqual(definitions, ['node a.mjs', 'node b.mjs']);
  assert.equal(supervisor.state(), 'running');
  await supervisor.stop();
  assert.deepEqual(terminated, [11, 12]);
  assert.equal(supervisor.state(), 'stopped');
});
