import test from 'node:test';
import assert from 'node:assert/strict';
import { AcquireAbortedError, CapacityExceededError, KeyedSemaphore } from '../src/core/keyed-semaphore.ts';

test('per-key limits serialize work for the same key', async () => {
  const semaphore = new KeyedSemaphore({ maxPerKey: 1, maxGlobal: 4, maxQueue: 4 });
  const first = await semaphore.acquire('client-a');
  let secondGranted = false;
  const second = semaphore.acquire('client-a').then(release => { secondGranted = true; return release; });
  await Promise.resolve();
  assert.equal(secondGranted, false);
  first();
  const releaseSecond = await second;
  assert.equal(secondGranted, true);
  releaseSecond();
  assert.equal(semaphore.stats().active, 0);
});

test('different keys run concurrently up to the global ceiling', async () => {
  const semaphore = new KeyedSemaphore({ maxPerKey: 2, maxGlobal: 2, maxQueue: 4 });
  const a = await semaphore.acquire('a');
  const b = await semaphore.acquire('b');
  assert.equal(semaphore.stats().active, 2);
  let thirdGranted = false;
  const third = semaphore.acquire('c').then(release => { thirdGranted = true; return release; });
  await Promise.resolve();
  assert.equal(thirdGranted, false, 'Global ceiling applies across keys');
  a();
  const releaseThird = await third;
  assert.equal(thirdGranted, true);
  b(); releaseThird();
});

test('the bounded queue rejects overload', async () => {
  const semaphore = new KeyedSemaphore({ maxPerKey: 1, maxGlobal: 1, maxQueue: 1 });
  const release = await semaphore.acquire('a');
  const queued = semaphore.acquire('b');
  await assert.rejects(semaphore.acquire('c'), CapacityExceededError);
  release();
  (await queued)();
});

test('aborting while queued frees the slot and rejects', async () => {
  const semaphore = new KeyedSemaphore({ maxPerKey: 1, maxGlobal: 1, maxQueue: 2 });
  const release = await semaphore.acquire('a');
  const controller = new AbortController();
  const queued = semaphore.acquire('b', { signal: controller.signal });
  controller.abort();
  await assert.rejects(queued, AcquireAbortedError);
  assert.equal(semaphore.stats().queued, 0);
  release();
  const next = await semaphore.acquire('c');
  next();
});

test('release is idempotent', async () => {
  const semaphore = new KeyedSemaphore({ maxPerKey: 1, maxGlobal: 1 });
  const release = await semaphore.acquire('a');
  release(); release();
  assert.equal(semaphore.stats().active, 0);
  const again = await semaphore.acquire('a');
  again();
});
