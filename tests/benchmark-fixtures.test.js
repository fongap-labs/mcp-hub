import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadFixtureScenarios, runFixtureScenario } from '../runtime/benchmark/fixtures/loader.ts';
import { fixtureHandlers } from '../runtime/benchmark/fixtures/tools.ts';
import { createDirectAdapter } from '../runtime/benchmark/adapters/direct.ts';

const directory = fileURLToPath(new URL('../runtime/benchmark/fixtures/scenarios', import.meta.url));

test('the built-in suite covers every category with unique, valid scenarios', () => {
  const scenarios = loadFixtureScenarios(directory);
  assert.deepEqual([...new Set(scenarios.map(scenario => scenario.category))].sort(),
    ['core', 'frontier', 'private', 'regression']);
  assert.equal(new Set(scenarios.map(scenario => scenario.id)).size, scenarios.length);
  for (const scenario of scenarios) {
    assert.ok(scenario.assertions.length > 0, scenario.id);
    assert.ok(scenario.steps.length > 0, scenario.id);
  }
});

test('executable scenarios pass in direct mode and private ones are blocked, not skipped', async () => {
  const scenarios = loadFixtureScenarios(directory);
  for (const scenario of scenarios) {
    const adapter = createDirectAdapter({ handlers: fixtureHandlers });
    const result = await runFixtureScenario(scenario, adapter);
    if (scenario.requirements.includes('private-node')) {
      assert.equal(result.status, 'Blocked', scenario.id);
      assert.match(result.results[0].error, /missing:private-node/);
    } else {
      assert.equal(result.status, 'Passed', scenario.id + ': ' + JSON.stringify(result.results[0]?.verdicts));
    }
  }
});

test('assertions are not vacuous: a mutated expectation fails', async () => {
  const scenarios = loadFixtureScenarios(directory).filter(scenario => scenario.category !== 'private');
  for (const scenario of scenarios) {
    const adapter = createDirectAdapter({ handlers: fixtureHandlers });
    const mutated = {
      ...scenario,
      assertions: [{ type: 'equals', value: { impossible: true } }, ...scenario.assertions],
    };
    const result = await runFixtureScenario(mutated, adapter);
    assert.equal(result.status, 'Failed', scenario.id);
  }
});
