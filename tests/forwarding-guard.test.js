import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORWARDING_HEADER, MAX_FORWARD_HOPS, beginForwarding, decodeForwardingHeader, encodeForwardingHeader, forward,
} from '../src/core/forwarding-guard.ts';

test('hops are tracked and loops are refused before the next hop', () => {
  let context = beginForwarding('trace-abcdefgh');
  const first = forward(context, 'node-a');
  assert.equal(first.allowed, true);
  assert.equal(first.next.hops, 1);
  assert.deepEqual(first.next.visited, ['node-a']);
  context = first.next;
  const second = forward(context, 'node-b');
  assert.equal(second.allowed, true);
  const loop = forward(second.next, 'node-a');
  assert.equal(loop.allowed, false);
  assert.equal(loop.reason, 'loop_detected');
  assert.equal(loop.next, second.next, 'A refused hop does not mutate the context');
});

test('the hop limit is enforced and configurable', () => {
  let context = beginForwarding('trace-abcdefgh');
  for (let hop = 1; hop <= MAX_FORWARD_HOPS; hop += 1) {
    const decision = forward(context, 'node-' + hop);
    assert.equal(decision.allowed, true, 'hop ' + hop);
    context = decision.next;
  }
  assert.equal(forward(context, 'node-next').reason, 'max_hops_exceeded');
  const short = forward(beginForwarding('trace-abcdefgh'), 'node-a', { maxHops: 1 });
  assert.equal(short.allowed, true);
  assert.equal(forward(short.next, 'node-b', { maxHops: 1 }).reason, 'max_hops_exceeded');
});

test('the forwarding header round-trips and is bounded', () => {
  const context = forward(forward(beginForwarding('trace-abcdefgh'), 'node-a').next, 'node-b').next;
  const header = encodeForwardingHeader(context);
  assert.equal(header, 'trace-abcdefgh;node-a,node-b');
  assert.deepEqual(decodeForwardingHeader(header), context);
  assert.deepEqual(decodeForwardingHeader('trace-abcdefgh;'), beginForwarding('trace-abcdefgh'));
  for (const malformed of [null, '', 'trace', 'short;node-a', 'trace-abcdefgh;node-a,node-a', 'trace-abcdefgh;' + 'x'.repeat(5000)]) {
    assert.equal(decodeForwardingHeader(malformed), null, JSON.stringify(malformed).slice(0, 40));
  }
  assert.equal(FORWARDING_HEADER, 'Mcp-Forwarding');
});

test('invalid contexts are rejected', () => {
  assert.throws(() => beginForwarding('short'), /invalid_trace_id/);
  assert.equal(forward({ traceId: 'trace-abcdefgh', visited: ['node-a'], hops: 2 }, 'node-b').reason, 'invalid_context');
  assert.equal(forward({ traceId: 'trace-abcdefgh', visited: ['node-a', 'node-a'], hops: 2 }, 'node-b').reason, 'invalid_context');
  assert.throws(() => forward(beginForwarding('trace-abcdefgh'), 'node-a', { maxHops: 0 }), /invalid_max_hops/);
});
