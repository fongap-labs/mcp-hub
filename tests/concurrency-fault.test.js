import test from 'node:test';
import assert from 'node:assert/strict';
import { processMcp } from '../src/gateway/router.ts';
import { EntitlementEngine } from '../src/core/entitlements.ts';
import { runWorkflow } from '../src/core/workflow.ts';

const endpoint = {
  id: 'default', path: '/', resourcePath: '',
  metadataPath: '/.well-known/oauth-protected-resource', name: 'conc', title: 'Concurrency',
};

function serverWith(callTool) {
  const module = {
    id: 'conc', description: 'conc', instructions: 'conc', endpoints: [endpoint],
    listTools: () => [
      { name: 'work', description: 'work', inputSchema: { type: 'object', properties: { index: { type: 'integer' } }, additionalProperties: false } },
      { name: 'flaky', description: 'flaky', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
      { name: 'progress', description: 'progress', inputSchema: { type: 'object', properties: { tag: { type: 'string' } }, additionalProperties: false } },
    ],
    callTool,
  };
  return { ...endpoint, module };
}

const auth = {
  clientId: 'mcp_conc', scopes: ['mcp:read'], allowedOwners: [], allowedResources: ['default'],
  allowedTools: ['conc:work', 'conc:flaky', 'conc:progress'], authVersion: 1,
};

const request = (name, args = {}, meta, headers = {}) => new Request('https://mcp.example/', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) },
  }),
});

async function sseEvents(response) {
  const events = [];
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += new TextDecoder().decode(chunk);
    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const part = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (part.startsWith('data: ')) events.push(JSON.parse(part.slice(6)));
    }
  }
  return events;
}

test('concurrent tool calls all execute exactly once with isolated results', async () => {
  let executions = 0;
  const seen = [];
  const server = serverWith(async (_name, args) => {
    executions += 1;
    const ticket = executions;
    await new Promise(resolve => setTimeout(resolve, 5));
    seen.push(args.index);
    return { index: args.index, ticket };
  });
  const responses = await Promise.all(Array.from({ length: 25 }, (_, index) => processMcp(request('work', { index }), {}, auth, server)));
  const bodies = await Promise.all(responses.map(response => response.json()));
  assert.equal(executions, 25);
  assert.equal(new Set(bodies.map(body => body.result.content[0].text)).size, 25, 'Every result is distinct');
  assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: 25 }, (_, index) => index));
});

test('intermittent connector faults are isolated per call', async () => {
  let calls = 0;
  const server = serverWith(async () => {
    calls += 1;
    if (calls % 3 === 0) throw new Error('upstream exploded with a secret');
    return { ok: true };
  });
  const responses = await Promise.all(Array.from({ length: 12 }, () => processMcp(request('flaky'), {}, auth, server)));
  const bodies = await Promise.all(responses.map(response => response.json()));
  const failures = bodies.filter(body => body.result?.isError === true);
  const successes = bodies.filter(body => body.result?.isError !== true);
  assert.equal(calls, 12);
  assert.equal(failures.length, 4);
  assert.equal(successes.length, 8);
  assert.ok(!JSON.stringify(failures).includes('secret'), 'Fault details are not leaked');
  assert.equal((await processMcp(request('flaky'), {}, auth, server)).status, 200, 'The server keeps answering');
});

test('concurrent progress streams stay separate', async () => {
  const server = serverWith(async (_name, args, _env, _auth, runtime) => {
    runtime?.reportProgress?.(1, 1, args.tag);
    return { tag: args.tag };
  });
  const modernMeta = token => ({
    progressToken: token,
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  });
  const modernHeaders = { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'progress' };
  const [first, second] = await Promise.all([
    processMcp(request('progress', { tag: 'one' }, modernMeta('p-1'), modernHeaders), {}, auth, server),
    processMcp(request('progress', { tag: 'two' }, modernMeta('p-2'), modernHeaders), {}, auth, server),
  ]);
  const [firstEvents, secondEvents] = await Promise.all([sseEvents(first), sseEvents(second)]);
  const notifications = events => events.filter(event => event.method === 'notifications/progress');
  assert.deepEqual(notifications(firstEvents).map(event => [event.params.progressToken, event.params.message]), [['p-1', 'one']]);
  assert.deepEqual(notifications(secondEvents).map(event => [event.params.progressToken, event.params.message]), [['p-2', 'two']]);
});

test('concurrent reservations never exceed a quota', async () => {
  const engine = new EntitlementEngine();
  engine.grant({ principalId: 'org-a', skillId: 'stats.describe', quota: 3 });
  const results = await Promise.all(Array.from({ length: 10 }, () => Promise.resolve().then(() => engine.reserve('org-a', 'stats.describe', 1))));
  assert.equal(results.filter(result => result.ok).length, 3, 'Exactly the quota is reserved');
  assert.ok(results.filter(result => !result.ok).every(result => result.reason === 'insufficient_quota'));
  assert.equal(engine.get('ent_1').reserved, 3);
});

test('parallel workflow executions do not share state', async () => {
  const definition = () => ({
    steps: Array.from({ length: 10 }, (_, index) => ({ id: 's' + index, toolId: 't', arguments: { index } })),
  });
  const [doubling, single] = await Promise.all([
    runWorkflow(definition(), async step => step.arguments.index * 2),
    runWorkflow(definition(), async step => step.arguments.index),
  ]);
  assert.deepEqual(doubling.steps.map(step => step.value), Array.from({ length: 10 }, (_, index) => index * 2));
  assert.deepEqual(single.steps.map(step => step.value), Array.from({ length: 10 }, (_, index) => index));
});
