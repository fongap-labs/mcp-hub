import test from 'node:test';
import assert from 'node:assert/strict';
import { createCliAgentAdapter } from '../runtime/benchmark/adapters/cli-agent.ts';
import { runScenario } from '../runtime/benchmark/core/runner.ts';

const scenario = (overrides = {}) => ({
  schemaVersion: 1, id: 'agent.cli', version: '1.0.0', category: 'core', requirements: [],
  input: { task: 'say hello' }, fixtures: {}, steps: [{ action: 'prompt', arguments: { prompt: 'hello' } }],
  assertions: [{ type: 'contains', value: 'agent saw: hello' }],
  seed: 1, repeats: 1, timeoutMs: 15000,
  budget: { maxToolCalls: 1, maxExternalModelRequests: 0 }, cleanup: 'remove',
  ...overrides,
});

test('the generic CLI agent adapter submits prompts over stdin', async () => {
  const adapter = createCliAgentAdapter({
    command: ['node', '-e', "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log('agent saw: '+s))"],
  });
  const capabilities = await adapter.discoverCapabilities();
  assert.ok(capabilities.features.includes('cli'));
  assert.ok(capabilities.features.includes('prompt:stdin'));
  assert.ok(capabilities.features.some(feature => feature.startsWith('version')));
  const result = await runScenario(scenario(), adapter, { mode: 'scripted' });
  assert.equal(result.status, 'Passed', JSON.stringify(result.results[0]?.verdicts));
});

test('non-zero exits are failed artifacts and invalid steps fail closed', async () => {
  const failing = createCliAgentAdapter({ command: ['node', '-e', 'process.exit(2)'] });
  const failed = await runScenario(scenario({ assertions: [{ type: 'task_status', expected: 'failed' }] }), failing, { mode: 'scripted' });
  assert.equal(failed.status, 'Passed');
  const adapter = createCliAgentAdapter({ command: ['node', '-e', 'process.exit(0)'] });
  const invalid = await runScenario(scenario({ steps: [{ action: 'other' }] }), adapter, { mode: 'scripted' });
  assert.equal(invalid.status, 'InfrastructureError');
  assert.match(invalid.results[0].error, /unknown_action/);
  assert.throws(() => createCliAgentAdapter({ command: [] }), /invalid_agent_command/);
});
