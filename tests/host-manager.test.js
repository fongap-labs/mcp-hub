import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalHostManager } from '../runtime/self-hosted/host-manager.ts';

const definition = { command: ['node', 'server.mjs'] };

function harness(options = {}) {
  const started = [];
  const closed = [];
  let now = 0;
  const manager = new LocalHostManager({
    now: () => now,
    startHost: () => {
      const host = { pid: started.length + 1, request: async () => ({}), close: async () => { closed.push(host.pid); } };
      started.push(host);
      return host;
    },
    ...options,
  });
  return { manager, started, closed, advance: ms => { now += ms; } };
}

test('hosts start on demand and are shared by concurrent callers', async () => {
  const { manager, started } = harness();
  assert.equal(manager.stats().hosts, 0, 'Nothing starts before the first use');
  const [first, second] = await Promise.all([manager.acquire('a', definition), manager.acquire('a', definition)]);
  assert.equal(first, second);
  assert.equal(started.length, 1, 'Startup is single-flight');
  assert.deepEqual(manager.stats(), { hosts: 1, busy: 1, idle: 0 });
  manager.release('a');
  assert.deepEqual(manager.stats(), { hosts: 1, busy: 1, idle: 0 }, 'One caller still holds it');
  manager.release('a');
  assert.deepEqual(manager.stats(), { hosts: 1, busy: 0, idle: 1 });
});

test('idle hosts are reaped after the idle window', async () => {
  const { manager, closed, advance } = harness({ idleMs: 100 });
  await manager.acquire('a', definition);
  manager.release('a');
  advance(99);
  assert.equal(await manager.reap(), 0, 'Still within the idle window');
  advance(1);
  assert.equal(await manager.reap(), 1);
  assert.deepEqual(closed, [1]);
  assert.equal(manager.stats().hosts, 0);
});

test('capacity evicts the oldest idle host or fails closed', async () => {
  const { manager, closed } = harness({ maxHosts: 1, idleMs: 1 });
  await manager.acquire('a', definition);
  manager.release('a');
  await manager.acquire('b', definition);
  assert.deepEqual(closed, [1], 'The idle host is evicted for the new key');
  await assert.rejects(manager.acquire('c', definition), /host_capacity_exceeded/);
  manager.release('b');
  assert.throws(() => manager.release('missing'), /unknown_host/);
});

test('drain closes everything and invalid keys are rejected', async () => {
  const { manager, closed } = harness();
  await manager.acquire('a', definition);
  await manager.acquire('b', definition);
  await manager.drain();
  assert.deepEqual(closed.sort(), [1, 2]);
  assert.equal(manager.stats().hosts, 0);
  await assert.rejects(manager.acquire('bad key', definition), /invalid_host_key/);
  assert.throws(() => new LocalHostManager({ maxHosts: 0 }), /invalid_max_hosts/);
});
