import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATS_METHOD_VERSION, binomialCumulative, binomialProbability, describe, normalProbability, similarityFactor,
} from '../src/services/stats/engine.ts';
import { STATS_METHODS, methodDescriptor } from '../src/services/stats/methods.ts';
import { callStatsTool, listStatsTools } from '../src/services/stats/index.ts';

function close(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected}, received ${actual}`);
}

test('descriptive statistics use linear-interpolation quantiles', () => {
  const summary = describe([1, 2, 3, 4]);
  assert.equal(summary.method, 'descriptive/linear-quantile');
  assert.equal(summary.version, STATS_METHOD_VERSION);
  assert.equal(summary.count, 4);
  assert.equal(summary.sum, 10);
  assert.equal(summary.mean, 2.5);
  assert.equal(summary.median, 2.5);
  assert.equal(summary.q1, 1.75);
  assert.equal(summary.q3, 3.25);
  assert.equal(summary.iqr, 1.5);
  assert.equal(summary.min, 1);
  assert.equal(summary.max, 4);
  close(summary.variance, 5 / 3, 1e-12, 'sample variance');
  close(summary.standardDeviation, Math.sqrt(5 / 3), 1e-12, 'standard deviation');
  assert.equal(summary.populationVariance, 1.25);
  const single = describe([5]);
  assert.equal(single.variance, null, 'Sample variance is undefined for one value');
  assert.equal(single.standardDeviation, null);
  assert.equal(single.median, 5);
  assert.throws(() => describe([]), /invalid_values/);
  assert.throws(() => describe([1, Number.NaN]), /invalid_values_1/);
});

test('normal cumulative probability matches reference values', () => {
  close(normalProbability(0).value, 0.5, 1e-7, 'Phi(0)');
  close(normalProbability(1).value, 0.8413447460685429, 1e-6, 'Phi(1)');
  close(normalProbability(1.96).value, 0.9750021048517795, 1e-6, 'Phi(1.96)');
  close(normalProbability(-2).value, 0.0227501319481792, 1e-6, 'Phi(-2)');
  close(normalProbability(100, 100, 15).value, 0.5, 1e-7, 'centered');
  assert.throws(() => normalProbability(0, 0, 0), /invalid_standard_deviation/);
});

test('binomial probabilities match exact combinatorial values', () => {
  close(binomialProbability(2, 5, 0.5).value, 0.3125, 1e-12, 'P(X=2)');
  close(binomialCumulative(2, 5, 0.5).value, 0.5, 1e-12, 'P(X<=2)');
  assert.equal(binomialProbability(0, 5, 0).value, 1);
  assert.equal(binomialProbability(1, 5, 0).value, 0);
  assert.equal(binomialProbability(5, 5, 1).value, 1);
  assert.throws(() => binomialProbability(6, 5, 0.5), /invalid_trials/);
  assert.throws(() => binomialProbability(1, 5, 1.5), /invalid_probability/);
});

test('similarity factor follows the Moore formula', () => {
  assert.equal(similarityFactor([10, 20, 30], [10, 20, 30]).value, 100);
  const result = similarityFactor([10, 20, 30], [11, 21, 31]);
  assert.equal(result.method, 'similarity-factor/moore');
  assert.equal(result.meanSquaredDifference, 1);
  close(result.value, 92.47425010840047, 1e-9, 'f2');
  assert.match(result.interpretation, /not a regulatory/);
  assert.throws(() => similarityFactor([1, 2], [1]), /profile_length_mismatch/);
});

test('every engine method has a versioned professional descriptor', async () => {
  const methodIds = [
    describe([1]).method,
    normalProbability(0).method,
    binomialProbability(1, 2, 0.5).method,
    similarityFactor([1], [2]).method,
  ];
  for (const methodId of methodIds) {
    const descriptor = methodDescriptor(methodId);
    assert.ok(descriptor, methodId);
    assert.equal(descriptor.version, STATS_METHOD_VERSION);
    assert.ok(descriptor.applicability.length > 0);
    assert.ok(descriptor.limitations.length > 0);
    assert.ok(descriptor.precision.numericTolerance > 0);
  }
  assert.equal(STATS_METHODS.length, methodIds.length);
  assert.ok(listStatsTools({}, {}).some(tool => tool.name === 'stats_methods'));
  const result = await callStatsTool('stats_methods', {}, {}, {});
  assert.deepEqual(result.methods, STATS_METHODS);
});
