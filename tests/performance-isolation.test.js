import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolIndex } from '../src/core/tool-index.ts';
import { validateArguments } from '../src/core/schema.ts';
import { runWorkflow } from '../src/core/workflow.ts';
import { CircuitBreaker, CircuitOpenError, withRetry } from '../src/core/resilience.ts';
import { processMcp } from '../src/gateway/router.ts';

function catalog(size) {
  return Array.from({ length: size }, (_, index) => ({
    toolId: 'demo:tool_' + String(index).padStart(3, '0'),
    moduleId: 'demo', name: 'tool_' + index,
    description: 'deterministic capability ' + index,
    tags: ['family' + (index % 7)],
    parameters: ['owner', 'repo'],
  }));
}

test('representative operations stay within a generous performance envelope', async () => {
  const started = performance.now();
  const index = new ToolIndex().addAll(catalog(500));
  for (let query = 0; query < 100; query += 1) index.search('capability family' + (query % 7), { limit: 20 });
  const schema = {
    type: 'object',
    properties: { name: { type: 'string', minLength: 2 }, count: { type: 'integer', minimum: 1 } },
    required: ['name'], additionalProperties: false,
  };
  for (let iteration = 0; iteration < 10000; iteration += 1) validateArguments(schema, { name: 'ok', count: 2 });
  const workflow = await runWorkflow({
    steps: Array.from({ length: 50 }, (_, step) => ({ id: 's' + step, toolId: 'demo:x', arguments: {} })),
  }, async () => 'ok');
  assert.equal(workflow.status, 'completed');
  const elapsed = performance.now() - started;
  // Envelope, not a micro-benchmark: catches accidental complexity regressions
  // without failing on a slow machine.
  assert.ok(elapsed < 5000, `Representative operations took ${elapsed.toFixed(0)}ms`);
});

test('a failing upstream does not take down healthy paths', async () => {
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 60000, now: () => 0 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    breaker.attempt();
    breaker.recordFailure();
  }
  assert.equal(breaker.state(), 'open');
  assert.throws(() => breaker.attempt(), CircuitOpenError);
  assert.equal(await withRetry(async () => 'healthy'), 'healthy', 'Independent work is unaffected by an open breaker');
  const other = new CircuitBreaker({ now: () => 0 });
  other.attempt(); other.recordSuccess();
  assert.equal(other.state(), 'closed', 'Breakers are per upstream');
});

test('one failing tool call does not break the MCP server', async () => {
  const module = {
    id: 'demo', description: 'demo', instructions: 'demo',
    endpoints: [{ id: 'default', path: '/', resourcePath: '', metadataPath: '/.well-known/oauth-protected-resource', name: 'demo', title: 'Demo' }],
    listTools: () => [{ name: 'boom', description: 'fails', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }],
    callTool: async () => { throw new Error('upstream exploded with secret detail'); },
  };
  const server = { ...module.endpoints[0], module };
  const auth = {
    clientId: 'c', scopes: ['mcp:read'], allowedOwners: [], allowedResources: ['default'],
    allowedTools: ['demo:boom'], authVersion: 0,
  };
  const call = () => new Request('https://mcp.example/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'boom', arguments: {} } }),
  });
  const body = await (await processMcp(call(), {}, auth, server)).json();
  assert.equal(body.result.isError, true);
  assert.ok(!JSON.stringify(body).includes('secret detail'), 'Internal error details are not leaked');
  const next = await processMcp(new Request('https://mcp.example/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  }), {}, auth, server);
  assert.equal(next.status, 200, 'The server still answers after a tool failure');
});
