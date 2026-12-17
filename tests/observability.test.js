import test from 'node:test';
import assert from 'node:assert/strict';
import { logEvent, operationalEvent } from '../src/observability.ts';

test('events have a fixed schema and only known fields', () => {
  const event = operationalEvent({
    type: 'tool.failure', severity: 'warn', clientId: 'mcp_client',
    toolId: 'github:github_get_repository', outcome: 'tool_error', durationMs: 12.4,
    prompt: 'SECRET', requestId: 'req_1',
  }, () => 1000);
  assert.deepEqual(event, {
    schemaVersion: 1, type: 'tool.failure', severity: 'warn', timestamp: 1000,
    requestId: 'req_1', clientId: 'mcp_client', toolId: 'github:github_get_repository',
    outcome: 'tool_error', durationMs: 12,
  });
  assert.ok(!('prompt' in event), 'Unknown fields are never copied');
  assert.ok(Object.isFrozen(event));
});

test('invalid fields are rejected', () => {
  assert.throws(() => operationalEvent({ type: 'Bad Type' }), /invalid_event_type/);
  assert.throws(() => operationalEvent({ type: 'ok', severity: 'debug' }), /invalid_severity/);
  assert.throws(() => operationalEvent({ type: 'ok', durationMs: -1 }), /invalid_duration/);
  assert.throws(() => operationalEvent({ type: 'ok', clientId: 'bad id' }), /invalid_client_id/);
  assert.throws(() => operationalEvent({ type: 'ok', outcome: 'Bad Outcome' }), /invalid_outcome/);
});

test('logEvent writes exactly one JSON line', () => {
  const lines = [];
  const event = logEvent({ type: 'dispatch.accepted', requestId: 'req_2' }, line => lines.push(line));
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), event);
});
