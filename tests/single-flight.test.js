import test from 'node:test';
import assert from 'node:assert/strict';
import { SingleFlight } from '../src/core/single-flight.ts';

test('concurrent identical work runs once and shares the result', async () => {
  const flight = new SingleFlight();
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const work = async () => { calls += 1; await gate; return calls; };
  const a = flight.run('k', work);
  const b = flight.run('k', work);
  assert.equal(calls, 1);
  release();
  assert.deepEqual(await Promise.all([a, b]), [1, 1]);
  assert.equal(calls, 1);
});

test('completed results replay while fresh and expire afterwards', async () => {
  let now = 0;
  const flight = new SingleFlight({ ttlMs: 1000, now: () => now });
  let calls = 0;
  const work = async () => { calls += 1; return 'v' + calls; };
  assert.equal(await flight.run('k', work), 'v1');
  assert.equal(await flight.run('k', work), 'v1', 'Cached result is replayed');
  assert.equal(calls, 1);
  now = 999;
  assert.equal(await flight.run('k', work), 'v1');
  now = 1000;
  assert.equal(await flight.run('k', work), 'v2', 'Expired entry runs again');
  assert.equal(calls, 2);
});

test('failures are never cached', async () => {
  const flight = new SingleFlight({ ttlMs: 1000 });
  let calls = 0;
  const failing = async () => { calls += 1; throw new Error('boom'); };
  await assert.rejects(flight.run('k', failing), /boom/);
  await assert.rejects(flight.run('k', failing), /boom/);
  assert.equal(calls, 2);
  assert.equal(flight.size, 0);
});

test('distinct keys stay independent and entries stay bounded', async () => {
  const flight = new SingleFlight({ maxEntries: 2, ttlMs: 10000 });
  const work = value => async () => value;
  await flight.run('a', work(1));
  await flight.run('b', work(2));
  await flight.run('c', work(3));
  assert.equal(flight.size, 2, 'Oldest completed entry is evicted');
  assert.equal(await flight.run('c', work(30)), 3);
  assert.equal(await flight.run('b', work(20)), 2, 'Evicted key recomputes');
});
