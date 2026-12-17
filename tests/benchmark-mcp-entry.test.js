import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createBenchmarkMcpServer } from '../runtime/benchmark/mcp/server.ts';
import { createMcpAdapter } from '../runtime/benchmark/adapters/mcp.ts';
import { runScenario } from '../runtime/benchmark/core/runner.ts';

const directory = fileURLToPath(new URL('../runtime/benchmark/fixtures/scenarios', import.meta.url));
const token = 'benchmark-token-' + 'x'.repeat(24);
const scenario = (overrides = {}) => ({
  schemaVersion: 1, id: 'mcp.entry', version: '1.0.0', category: 'core', requirements: [],
  input: { task: 'x' }, fixtures: {}, steps: [],
  assertions: [{ type: 'task_status', expected: 'completed' }],
  seed: 1, repeats: 1, timeoutMs: 5000,
  budget: { maxToolCalls: 5, maxExternalModelRequests: 0 }, cleanup: 'remove',
  ...overrides,
});

test('the benchmark MCP entry requires a bearer token', async () => {
  const server = createBenchmarkMcpServer({ token, fixturesDirectory: directory });
  await server.start();
  try {
    const unauthorized = await fetch(server.baseUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unauthorized.status, 401);
    const wrong = await fetch(server.baseUrl, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'y'.repeat(32) }, body: '{}',
    });
    assert.equal(wrong.status, 401);
  } finally { await server.stop(); }
});

test('an MCP client can list and run scenarios through the entry', async () => {
  const server = createBenchmarkMcpServer({ token, fixturesDirectory: directory });
  await server.start();
  try {
    const adapter = createMcpAdapter({ baseUrl: server.baseUrl, headers: { Authorization: 'Bearer ' + token } });
    const capabilities = await adapter.discoverCapabilities();
    assert.ok(capabilities.features.includes('reachable'));
    const result = await runScenario(scenario({
      steps: [
        { action: 'tools/call', arguments: { name: 'benchmark_list_scenarios', arguments: {} } },
        { action: 'tools/call', arguments: { name: 'benchmark_run_scenario', arguments: { id: 'core.mean' } } },
      ],
      assertions: [
        { type: 'tool_execution_count', path: 'benchmark_list_scenarios', expected: 1 },
        { type: 'tool_execution_count', path: 'benchmark_run_scenario', expected: 1 },
        { type: 'contains', value: 'core.mean' },
      ],
    }), adapter);
    assert.equal(result.status, 'Passed', JSON.stringify(result.results[0]?.verdicts));
  } finally { await server.stop(); }
});
