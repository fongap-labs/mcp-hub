import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createCliAdapter, sanitizeEnvironment } from '../runtime/benchmark/adapters/cli.ts';
import { assertLoopbackBaseUrl, createHttpAdapter } from '../runtime/benchmark/adapters/http.ts';
import { runScenario } from '../runtime/benchmark/core/runner.ts';

const scenario = (overrides = {}) => ({
  schemaVersion: 1, id: 'adapters.case', version: '1.0.0', category: 'core', requirements: [],
  input: { task: 'x' }, fixtures: { 'seed.txt': 'seed' }, steps: [],
  assertions: [{ type: 'task_status', expected: 'completed' }],
  seed: 1, repeats: 1, timeoutMs: 5000,
  budget: { maxToolCalls: 5, maxExternalModelRequests: 0 }, cleanup: 'remove',
  ...overrides,
});

test('CLI adapter runs a bounded child in the isolated workspace', async () => {
  const adapter = createCliAdapter({
    command: ['node', '-e', "require('fs').writeFileSync('out.txt','ok');console.log('hello')"],
  });
  const result = await runScenario(scenario({
    steps: [{ action: 'run' }],
    assertions: [
      { type: 'contains', value: 'hello' },
      { type: 'file_exists', path: 'out.txt' },
      { type: 'tool_execution_count', path: 'run', expected: 1 },
    ],
  }), adapter);
  assert.equal(result.status, 'Passed', JSON.stringify(result.results[0]?.verdicts));
});

test('CLI adapter never inherits credential variables', async () => {
  const adapter = createCliAdapter({ command: ['node', '-e', "console.log(process.env.OPENAI_API_KEY ?? 'absent')"] });
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'must-not-leak';
  try {
    const result = await runScenario(scenario({
      steps: [{ action: 'run' }],
      assertions: [{ type: 'contains', value: 'absent' }],
    }), adapter);
    assert.equal(result.status, 'Passed');
  } finally {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
  }
  const sanitized = sanitizeEnvironment({ PATH: 'x', GITHUB_TOKEN: 'y', MCP_RUNTIME_KEY: 'z' });
  assert.equal(sanitized.GITHUB_TOKEN, undefined);
  assert.equal(sanitized.MCP_RUNTIME_KEY, undefined);
  assert.equal(sanitizeEnvironment({ PATH: 'x' }, { EXPLICIT: '1' }).EXPLICIT, '1');
});

test('CLI adapter reports non-zero exits as failed artifacts', async () => {
  const adapter = createCliAdapter({ command: ['node', '-e', 'process.exit(3)'] });
  const result = await runScenario(scenario({
    steps: [{ action: 'run' }],
    assertions: [{ type: 'task_status', expected: 'failed' }],
  }), adapter);
  assert.equal(result.status, 'Passed');
});

test('HTTP adapter is loopback-only and stays on its origin', async () => {
  assert.throws(() => assertLoopbackBaseUrl('https://api.openai.com'), /loopback_only/);
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ path: request.url, ok: true }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const adapter = createHttpAdapter({ baseUrl: 'http://127.0.0.1:' + port });
    const result = await runScenario(scenario({
      steps: [{ action: 'request', arguments: { method: 'POST', path: '/echo', body: { hello: 'world' } } }],
      assertions: [{ type: 'contains', value: '"ok":true' }],
    }), adapter);
    assert.equal(result.status, 'Passed');
    const escaped = await runScenario(scenario({
      steps: [{ action: 'request', arguments: { path: 'https://evil.example/' } }],
    }), adapter);
    assert.equal(escaped.status, 'InfrastructureError');
    assert.match(escaped.results[0].error, /cross_origin_request/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
