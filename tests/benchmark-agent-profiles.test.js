import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAgentProfileAdapter, listAgentProfiles, resolveAgentProfile } from '../runtime/benchmark/adapters/agent-profiles.ts';
import { createAcpAdapter } from '../runtime/benchmark/adapters/acp.ts';
import { runScenario } from '../runtime/benchmark/core/runner.ts';

const fixture = name => fileURLToPath(new URL('./fixtures/' + name, import.meta.url));

const scenario = (overrides = {}) => ({
  schemaVersion: 1,
  id: 'agent.prompt',
  version: '1.0.0',
  category: 'core',
  requirements: [],
  input: { task: 'answer the prompt' },
  fixtures: {},
  steps: [{ action: 'prompt', arguments: { prompt: 'hello agent' } }],
  assertions: [{ type: 'contains', value: 'hello agent' }],
  seed: 11,
  repeats: 1,
  timeoutMs: 15000,
  budget: { maxToolCalls: 2, maxExternalModelRequests: 0 },
  cleanup: 'remove',
  ...overrides,
});

test('agent profiles are declarative defaults with full overrides', () => {
  const ids = listAgentProfiles().map(profile => profile.id);
  for (const id of ['delta', 'codex', 'claude-code', 'opencode', 'deepseek-harness']) assert.ok(ids.includes(id), id);
  const delta = resolveAgentProfile('delta');
  assert.deepEqual(delta.command, ['delta']);
  assert.equal(delta.promptMode, 'stdin');
  const branch = resolveAgentProfile('delta', {
    command: ['node', 'apps/cli/dist/index.js'],
    promptMode: 'argv',
    env: { DELTA_BRANCH: 'feature-x', DELTA_KERNEL: 'k2' },
  });
  assert.deepEqual(branch.command, ['node', 'apps/cli/dist/index.js']);
  assert.equal(branch.promptMode, 'argv');
  assert.equal(branch.env.DELTA_BRANCH, 'feature-x');
  assert.throws(() => resolveAgentProfile('unknown-product'), /unknown_agent_profile/);
  assert.throws(() => resolveAgentProfile('delta', { command: [] }), /invalid_agent_command/);
  assert.throws(() => resolveAgentProfile('delta', { promptMode: 'shell' }), /invalid_prompt_mode/);
  const first = listAgentProfiles();
  first[0].command.push('mutated');
  assert.notDeepEqual(listAgentProfiles()[0].command, first[0].command);
});

test('a profile adapter probes the executable instead of trusting its name', async () => {
  const adapter = createAgentProfileAdapter('delta', { command: [process.execPath, fixture('cli-agent.mjs')] });
  const capabilities = await adapter.discoverCapabilities();
  assert.equal(capabilities.id, 'cli-agent');
  assert.ok(capabilities.features.includes('version:fixture-agent 9.9.9'), capabilities.features.join(','));
  assert.ok(capabilities.modes.includes('scripted'));
});

test('a profile adapter runs a prompt scenario end to end', async () => {
  const adapter = createAgentProfileAdapter('delta', { command: [process.execPath, fixture('cli-agent.mjs')] });
  const result = await runScenario(scenario({
    assertions: [
      { type: 'contains', value: 'hello agent' },
      { type: 'file_exists', path: 'agent-output.txt' },
      { type: 'task_status', expected: 'completed' },
    ],
  }), adapter, { mode: 'scripted' });
  assert.equal(result.status, 'Passed');
});

test('ACP capabilities come from the initialize response', async () => {
  const adapter = createAcpAdapter({ command: [process.execPath, fixture('acp-agent.mjs')] });
  const capabilities = await adapter.discoverCapabilities();
  assert.equal(capabilities.id, 'acp');
  for (const feature of ['acp', 'protocol:1', 'load_session', 'embedded_context']) {
    assert.ok(capabilities.features.includes(feature), feature + ' in ' + capabilities.features.join(','));
  }
  assert.ok(!capabilities.features.includes('prompt_image'));
});

test('ACP prompts run in a session and permission requests are denied', async () => {
  const adapter = createAcpAdapter({ command: [process.execPath, fixture('acp-agent.mjs')] });
  const result = await runScenario(scenario({
    assertions: [
      { type: 'tool_execution_count', path: 'echo', expected: 1 },
      { type: 'contains', value: 'end_turn' },
      { type: 'task_status', expected: 'completed' },
    ],
  }), adapter, { mode: 'scripted' });
  assert.equal(result.status, 'Passed', JSON.stringify(result.results));
});

test('ACP constructors reject unsafe configuration', () => {
  assert.throws(() => createAcpAdapter({ command: [] }), /invalid_acp_command/);
  assert.throws(() => createAcpAdapter({ command: ['x'], maxOutputBytes: 10 }), /invalid_max_output/);
});
