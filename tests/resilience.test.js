import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CircuitBreaker, CircuitOpenError, DEFAULT_RETRY_POLICY, RetryAbortedError, retryDelay, withRetry,
} from '../src/core/resilience.ts';

test('retries transient failures with bounded exponential backoff', async () => {
  const delays = [];
  let calls = 0;
  const result = await withRetry(async () => {
    calls += 1;
    if (calls < 3) throw new Error('transient');
    return 'ok';
  }, { retryOn: () => true, sleep: async ms => { delays.push(ms); }, random: () => 0.5 });
  assert.equal(result, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [150, 300]);
});

test('stops at maxAttempts and rethrows the last error', async () => {
  let calls = 0;
  await assert.rejects(withRetry(async () => {
    calls += 1;
    throw new Error('boom ' + calls);
  }, { policy: { maxAttempts: 3 }, retryOn: () => true, sleep: async () => {} }), /boom 3/);
  assert.equal(calls, 3);
});

test('never retries unless the caller says the operation is safe', async () => {
  let calls = 0;
  await assert.rejects(withRetry(async () => {
    calls += 1;
    throw new Error('external write failed');
  }, { sleep: async () => {} }), /external write failed/);
  assert.equal(calls, 1, 'An external write is never retried automatically');
});

test('an aborted caller stops before the next attempt', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(withRetry(async () => {
    calls += 1;
    controller.abort();
    throw new Error('x');
  }, { retryOn: () => true, sleep: async () => {}, signal: controller.signal }), RetryAbortedError);
  assert.equal(calls, 1);
});

test('backoff is capped and jitter stays within bounds', () => {
  const policy = { ...DEFAULT_RETRY_POLICY, baseDelayMs: 1000, maxDelayMs: 4000, jitter: 0.5 };
  assert.equal(retryDelay(1, policy, () => 0), 500);
  assert.equal(retryDelay(1, policy, () => 1), 1000);
  assert.equal(retryDelay(10, policy, () => 1), 4000);
  assert.equal(retryDelay(10, policy, () => 0), 2000);
});

test('the circuit breaker opens, probes and recovers', () => {
  let now = 0;
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 1000, now: () => now });
  breaker.attempt(); breaker.recordSuccess();
  assert.equal(breaker.state(), 'closed');
  breaker.attempt(); breaker.recordFailure();
  assert.equal(breaker.state(), 'closed');
  breaker.attempt(); breaker.recordFailure();
  assert.equal(breaker.state(), 'open');
  assert.throws(() => breaker.attempt(), CircuitOpenError);
  now = 999;
  assert.equal(breaker.state(), 'open');
  now = 1000;
  assert.equal(breaker.state(), 'half-open');
  breaker.attempt();
  assert.throws(() => breaker.attempt(), CircuitOpenError, 'only one half-open probe');
  breaker.recordFailure();
  assert.equal(breaker.state(), 'open');
  now = 2000;
  breaker.attempt();
  breaker.recordSuccess();
  assert.equal(breaker.state(), 'closed');
});
