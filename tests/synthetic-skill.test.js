import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSyntheticProfile } from '../src/services/synthetic/rules.ts';
import { SYNTHETIC_DISCLOSURE, callSyntheticTool, listSyntheticTools } from '../src/services/synthetic/index.ts';

test('the synthetic rule is deterministic and bounded', () => {
  assert.deepEqual(evaluateSyntheticProfile([90]), {
    ruleId: 'synthetic.profile-band', ruleVersion: '1.0.0', score: 90, classification: 'pass',
    basis: 'synthetic band rule for demonstration; not a regulatory or quality criterion',
  });
  assert.equal(evaluateSyntheticProfile([75]).classification, 'review');
  assert.equal(evaluateSyntheticProfile([50]).classification, 'fail');
  assert.equal(evaluateSyntheticProfile([70, 80]).score, 75);
  assert.throws(() => evaluateSyntheticProfile([]), /invalid_profile/);
  assert.throws(() => evaluateSyntheticProfile([1, Number.NaN]), /invalid_profile/);
});

test('callers receive results and metadata, never rule internals', async () => {
  const level = asset => SYNTHETIC_DISCLOSURE.find(entry => entry.asset === asset)?.level;
  assert.equal(level('internal-rule'), 'never');
  assert.equal(level('source-code'), 'never');
  assert.equal(level('knowledge'), 'summary');
  assert.equal(level('configuration'), 'owner-only');
  assert.equal(level('training-data'), undefined, 'Undeclared assets are denied by default');
  const info = await callSyntheticTool('synthetic_skill_info', {}, {}, { clientId: 'mcp_client' });
  assert.equal(info.availabilityClass, 'A1');
  assert.equal(info.dataClassification, 'L1');
  assert.equal(info.disclosure.find(entry => entry.asset === 'internal-rule').level, 'never');
  const result = await callSyntheticTool('synthetic_rule_evaluate', { profile: [80, 90] }, {}, {});
  assert.deepEqual(Object.keys(result), ['ruleId', 'ruleVersion', 'score', 'classification', 'basis']);
  assert.equal(result.score, 85);
  assert.equal(listSyntheticTools({}, {}).length, 2);
});
