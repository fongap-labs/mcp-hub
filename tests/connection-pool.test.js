import test from 'node:test';
import assert from 'node:assert/strict';
import { ConnectionPool } from '../src/core/connection-pool.ts';

function harness(options = {}) {
  let created = 0;
  const closed = [];
  const pool = new ConnectionPool({
    create: async key => {
      created += 1;
      await new Promise(resolve => setTimeout(resolve, 1));
      return { key, n: created };
    },
    close: value => { closed.push(value.key); },
    ...options,
  });
  return { pool, created: () => created, closed };
}

test('connections are reused while idle and healthy', async () => {
  const { pool, created } = harness();
  const first = await pool.acquire('a');
  pool.release('a');
  const second = await pool.acquire('a');
  assert.equal(second, first, 'The same connection is reused');
  assert.equal(created(), 1);
  assert.equal(pool.snapshot()[0].uses, 2);
  assert.deepEqual(pool.stats(), { total: 1, idle: 0, inUse: 1 });
});

test('concurrent acquisition shares one creation', async () => {
  const { pool, created } = harness();
  const [first, second] = await Promise.all([pool.acquire('a'), pool.acquire('a')]);
  assert.equal(first, second);
  assert.equal(created(), 1);
});

test('capacity evicts the oldest idle connection', async () => {
  let now = 0;
  const { pool, closed } = harness({ maxTotal: 1, now: () => now });
  await pool.acquire('a'); pool.release('a'); now += 10;
  await pool.acquire('b');
  assert.deepEqual(closed, ['a']);
  assert.deepEqual(pool.snapshot().map(entry => entry.key), ['b']);
  await assert.rejects(pool.acquire('c'), /capacity_exceeded/);
});

test('expired or unhealthy connections are replaced', async () => {
  let now = 0;
  const expiring = harness({ maxIdleMs: 100, now: () => now });
  await expiring.pool.acquire('a'); expiring.pool.release('a');
  now = 101;
  await expiring.pool.acquire('a');
  assert.equal(expiring.created(), 2, 'An idle-expired connection is recreated');

  const unhealthy = harness({ healthy: value => value.n !== 1 });
  await unhealthy.pool.acquire('a'); unhealthy.pool.release('a');
  const replacement = await unhealthy.pool.acquire('a');
  assert.equal(replacement.n, 2);
  assert.equal(unhealthy.created(), 2, 'An unhealthy connection is not reused');
});

test('invalidate, reap and drain close connections', async () => {
  let now = 0;
  const { pool, closed } = harness({ maxIdleMs: 100, now: () => now });
  await pool.acquire('a'); pool.release('a');
  await pool.acquire('b'); pool.release('b');
  assert.equal(await pool.reap(), 0);
  now = 101;
  assert.equal(await pool.reap(), 2);
  assert.deepEqual([...closed].sort(), ['a', 'b']);
  await pool.acquire('c');
  assert.equal(await pool.invalidate('c'), true);
  assert.equal(await pool.invalidate('c'), false);
  await pool.acquire('d');
  await pool.drain();
  assert.deepEqual(pool.stats(), { total: 0, idle: 0, inUse: 0 });
  assert.deepEqual([...closed].sort(), ['a', 'b', 'c', 'd']);
});

test('invalid configuration and keys are rejected', async () => {
  assert.throws(() => new ConnectionPool({}), /pool_create_required/);
  assert.throws(() => new ConnectionPool({ create: async () => ({}), maxTotal: 0 }), /invalid_max_total/);
  const { pool } = harness();
  await assert.rejects(pool.acquire(''), /invalid_key/);
  assert.throws(() => pool.release('missing'), /unknown_connection/);
});
