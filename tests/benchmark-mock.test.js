import test from 'node:test';
import assert from 'node:assert/strict';
import { MockModelEngine, chunkText, encodeSse } from '../runtime/benchmark/mock/engine.ts';
import { MockRecorder, ReplayStore, redactRecord } from '../runtime/benchmark/mock/recorder.ts';
import { FaultInjector } from '../runtime/benchmark/mock/faults.ts';
import { createMockModelServer } from '../runtime/benchmark/mock/server.ts';

const script = [
  { text: 'Hello benchmark' },
  { toolCall: { name: 'echo', arguments: { value: 'hi' } } },
  { error: { code: 'UPSTREAM_OVERLOADED', message: 'try later' } },
];

test('the scripted engine is deterministic and never calls a model', () => {
  const engine = new MockModelEngine(script, { chunkSize: 4 });
  assert.equal(engine.turnCount, 3);
  assert.deepEqual(engine.handleTurn(), { type: 'text', text: 'Hello benchmark', done: true });
  const tool = engine.handleTurn();
  assert.equal(tool.type, 'tool_call');
  assert.equal(tool.toolCall.id, 'call_2');
  assert.deepEqual(tool.toolCall.arguments, { value: 'hi' });
  assert.equal(engine.handleTurn().type, 'error');
  const exhausted = engine.handleTurn();
  assert.equal(exhausted.type, 'error');
  assert.equal(exhausted.error.code, 'SCRIPT_EXHAUSTED');
  assert.equal(engine.isExhausted(), true);
  assert.throws(() => new MockModelEngine([]), /script_requires_turns/);
});

test('SSE encoding is chunked and protocol-shaped', () => {
  assert.deepEqual(chunkText('abcdef', 2), ['ab', 'cd', 'ef']);
  assert.deepEqual(chunkText('', 2), ['']);
  const chat = encodeSse('openai-chat', { type: 'text', text: 'abcdef', done: true }, 2);
  assert.equal(chat.at(-1), 'data: [DONE]');
  assert.equal(chat.length, 4);
  assert.ok(chat[0].includes('"content":"ab"'));
  const anthropic = encodeSse('anthropic-messages', { type: 'text', text: 'ab', done: true }, 2);
  assert.ok(anthropic[0].startsWith('event: content_block_start'));
  assert.ok(anthropic.at(-1).includes('message_stop'));
  const responses = encodeSse('openai-responses', { type: 'text', text: 'ab', done: true }, 2);
  assert.ok(responses.at(-1).startsWith('event: response.completed'));
  const toolEvents = encodeSse('openai-chat', { type: 'tool_call', toolCall: { name: 'echo', arguments: { value: 'hi' }, id: 'call_1' }, done: false }, 4);
  const argumentParts = toolEvents.map(event => {
    try { return JSON.parse(event.replace(/^data: /, '')).choices?.[0]?.delta?.tool_calls?.[0]?.function?.arguments ?? ''; }
    catch { return ''; }
  }).join('');
  assert.equal(argumentParts, '{"value":"hi"}');
});

test('records are redacted and replayed offline', () => {
  const recorder = new MockRecorder({ now: () => 42 });
  const request = {
    headers: { authorization: 'Bearer ghp_' + 'a'.repeat(30), 'content-type': 'application/json' },
    body: { prompt: 'use sk-abcdefgh12345678 now' },
  };
  recorder.record({ protocol: 'openai-chat', request, responseEvents: ['data: {"ok":true}\n\n'], status: 200 });
  const file = recorder.export();
  assert.equal(file.simulated, true);
  assert.equal(file.createdAt, 42);
  const exported = JSON.stringify(file);
  assert.ok(!exported.includes('ghp_'));
  assert.ok(!exported.includes('sk-abcdefgh12345678'));
  assert.ok(exported.includes('[REDACTED]'));
  assert.ok(JSON.stringify(request).includes('ghp_'), 'The original record is untouched');
  assert.deepEqual(redactRecord('plain'), 'plain');

  const store = new ReplayStore(file);
  const match = store.next('openai-chat', request);
  assert.equal(match.status, 200);
  assert.equal(store.next('anthropic-messages', request), undefined, 'Protocols never cross-match');
  const strict = new ReplayStore(file, { strictOrdering: true });
  assert.equal(strict.next('openai-chat', request).status, 200);
  assert.equal(strict.next('openai-chat', request), undefined, 'Strict replay consumes each exchange once');
});

test('faults trigger deterministically and recover', () => {
  const injector = new FaultInjector([{ kind: 'rate_limit', triggerOn: 2, times: 2 }]);
  assert.equal(injector.evaluate(), null);
  assert.equal(injector.evaluate(), 'rate_limit');
  assert.equal(injector.evaluate(), 'rate_limit');
  assert.equal(injector.evaluate(), null);
  assert.equal(injector.attempt, 4);
  assert.equal(FaultInjector.outcome('rate_limit').status, 429);
  assert.equal(FaultInjector.outcome('server_error').status, 500);
  assert.equal(FaultInjector.outcome('timeout').status, 0);
  assert.equal(FaultInjector.outcome('stream_abort').abortAfterEvents, 2);
  assert.equal(FaultInjector.outcome('invalid_json').rawBody, '{"broken":');
  assert.equal(FaultInjector.outcome('duplicate_response').duplicate, true);
  assert.equal(FaultInjector.outcome('tool_lost').status, 502);
  assert.equal(FaultInjector.outcome('plugin_crash').status, 500);
  assert.equal(FaultInjector.outcome('context_exhausted').status, 400);
  assert.equal(FaultInjector.outcome('file_conflict').status, 409);
  assert.equal(FaultInjector.outcome('process_exit').connectionDrop, true);
  assert.equal(FaultInjector.outcome('task_cancel').status, 499);
  assert.equal(FaultInjector.outcome('pause_resume').connectionDrop, true);
  assert.throws(() => new FaultInjector([{ kind: 'unknown', triggerOn: 1 }]), /invalid_fault_kind/);
  assert.throws(() => new FaultInjector([{ kind: 'timeout', triggerOn: 0 }]), /invalid_trigger/);
});

test('dropped connections recover on the next attempt', async () => {
  const engine = new MockModelEngine([{ text: 'ok' }], { chunkSize: 2 });
  const faults = new FaultInjector([{ kind: 'process_exit', triggerOn: 1 }, { kind: 'pause_resume', triggerOn: 2 }]);
  const server = createMockModelServer({ engine, faults });
  await server.start();
  try {
    const dropped = await fetch(server.baseUrl + '/v1/chat/completions', { method: 'POST', body: '{}' })
      .then(response => response.text()).catch(() => '');
    assert.equal(dropped, '', 'A dropped connection carries no data');
    const paused = await fetch(server.baseUrl + '/v1/chat/completions', { method: 'POST', body: '{}' })
      .then(response => response.text()).catch(() => '');
    assert.equal(paused, '');
    const resumed = await fetch(server.baseUrl + '/v1/chat/completions', { method: 'POST', body: '{}' })
      .then(response => response.text());
    assert.ok(resumed.includes('"content":"ok"'), 'After the fault recovers the scripted turn is served');
  } finally {
    await server.stop();
  }
});

test('the loopback mock model server streams protocol SSE and records requests', async () => {
  const engine = new MockModelEngine([{ text: 'Hello world' }, { toolCall: { name: 'echo', arguments: { value: 1 } } }], { chunkSize: 4 });
  const recorder = new MockRecorder();
  const server = createMockModelServer({ engine, recorder });
  await server.start();
  try {
    const chat = await fetch(server.baseUrl + '/v1/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stream: true, messages: [] }),
    });
    assert.equal(chat.headers.get('content-type'), 'text/event-stream');
    const chatText = await chat.text();
    assert.ok(chatText.includes('"content":"Hell"'));
    assert.ok(chatText.trimEnd().endsWith('data: [DONE]'));
    const anthropic = await (await fetch(server.baseUrl + '/v1/messages', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stream: true }),
    })).text();
    assert.ok(anthropic.includes('event: message_stop'));
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[0].protocol, 'openai-chat');
    assert.equal(recorder.size, 2);
    const health = await (await fetch(server.baseUrl + '/health')).json();
    assert.deepEqual(health, { ok: true });
  } finally {
    await server.stop();
  }
});

test('the mock server injects faults, aborts streams and keeps bad JSON visible', async () => {
  const engine = new MockModelEngine([{ text: 'abcdef' }], { chunkSize: 1 });
  const faults = new FaultInjector([
    { kind: 'rate_limit', triggerOn: 1 },
    { kind: 'stream_abort', triggerOn: 2 },
    { kind: 'invalid_json', triggerOn: 3 },
  ]);
  const server = createMockModelServer({ engine, faults });
  await server.start();
  try {
    const limited = await fetch(server.baseUrl + '/v1/chat/completions', { method: 'POST', body: '{}' });
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, 'rate_limit');
    const abortedText = await fetch(server.baseUrl + '/v1/chat/completions', { method: 'POST', body: '{}' })
      .then(response => response.text()).catch(() => '');
    assert.ok(!abortedText.includes('[DONE]'), 'The stream is aborted before completion');
    const broken = await fetch(server.baseUrl + '/v1/chat/completions', { method: 'POST', body: '{}' });
    assert.equal(await broken.text(), '{"broken":');
  } finally {
    await server.stop();
  }
});
