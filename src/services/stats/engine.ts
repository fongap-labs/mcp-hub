/**
 * Deterministic professional-compute primitives.
 *
 * Every method is named and versioned so results stay reproducible and
 * auditable. These functions return mathematical values only: a similarity
 * factor or a descriptive statistic is never a regulatory, medical or quality
 * release conclusion.
 */

export const STATS_METHOD_VERSION = '1.0.0';

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('invalid_' + label);
  return value;
}

function values(input: unknown, label: string): number[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 1000) throw new TypeError('invalid_' + label);
  return input.map((value, index) => finite(value, label + '_' + index));
}

function sorted(input: readonly number[]): number[] {
  return [...input].sort((a, b) => a - b);
}

/** Linear interpolation between closest ranks (the R-7 / NumPy default). */
function quantile(ordered: readonly number[], probability: number): number {
  if (ordered.length === 1) return ordered[0]!;
  const position = (ordered.length - 1) * probability;
  const lower = Math.floor(position), upper = Math.ceil(position);
  const weight = position - lower;
  return ordered[lower]! * (1 - weight) + ordered[upper]! * weight;
}

export interface DescriptiveSummary {
  method: string;
  version: string;
  count: number;
  sum: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  q1: number;
  q3: number;
  iqr: number;
  variance: number | null;
  populationVariance: number | null;
  standardDeviation: number | null;
}

export function describe(input: readonly number[]): DescriptiveSummary {
  const sample = values(input, 'values');
  const ordered = sorted(sample);
  const count = ordered.length;
  const sum = ordered.reduce((total, value) => total + value, 0);
  const mean = sum / count;
  const squared = ordered.reduce((total, value) => total + (value - mean) ** 2, 0);
  const variance = count > 1 ? squared / (count - 1) : null;
  const q1 = quantile(ordered, 0.25), q3 = quantile(ordered, 0.75);
  return {
    method: 'descriptive/linear-quantile', version: STATS_METHOD_VERSION,
    count, sum, mean, median: quantile(ordered, 0.5),
    min: ordered[0]!, max: ordered[count - 1]!,
    q1, q3, iqr: q3 - q1,
    variance, populationVariance: count > 0 ? squared / count : null,
    standardDeviation: variance === null ? null : Math.sqrt(variance),
  };
}

/** Abramowitz & Stegun 7.1.26; absolute error below 1.5e-7. */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absolute = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * absolute);
  const polynomial = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return sign * (1 - polynomial * Math.exp(-absolute * absolute));
}

export interface ProbabilityResult {
  method: string;
  version: string;
  value: number;
}

export function normalProbability(x: number, mean = 0, standardDeviation = 1): ProbabilityResult {
  finite(x, 'x'); finite(mean, 'mean');
  if (!Number.isFinite(standardDeviation) || standardDeviation <= 0) throw new TypeError('invalid_standard_deviation');
  const z = (x - mean) / standardDeviation;
  return {
    method: 'probability/normal-cdf', version: STATS_METHOD_VERSION,
    value: 0.5 * (1 + erf(z / Math.SQRT2)),
  };
}

function logFactorial(n: number): number {
  let total = 0;
  for (let i = 2; i <= n; i++) total += Math.log(i);
  return total;
}

export function binomialProbability(k: number, trials: number, probability: number): ProbabilityResult {
  if (!Number.isSafeInteger(k) || k < 0) throw new TypeError('invalid_k');
  if (!Number.isSafeInteger(trials) || trials < 1 || trials > 10000 || k > trials) throw new TypeError('invalid_trials');
  finite(probability, 'probability');
  if (probability < 0 || probability > 1) throw new TypeError('invalid_probability');
  let value: number;
  if (probability === 0) value = k === 0 ? 1 : 0;
  else if (probability === 1) value = k === trials ? 1 : 0;
  else {
    const logPmf = logFactorial(trials) - logFactorial(k) - logFactorial(trials - k) +
      k * Math.log(probability) + (trials - k) * Math.log1p(-probability);
    value = Math.exp(logPmf);
  }
  return { method: 'probability/binomial-pmf', version: STATS_METHOD_VERSION, value };
}

export function binomialCumulative(k: number, trials: number, probability: number): ProbabilityResult {
  if (!Number.isSafeInteger(k) || k < 0) throw new TypeError('invalid_k');
  if (!Number.isSafeInteger(trials) || trials < 1 || trials > 10000 || k > trials) throw new TypeError('invalid_trials');
  let total = 0;
  for (let i = 0; i <= k; i++) total += binomialProbability(i, trials, probability).value;
  return { method: 'probability/binomial-cdf', version: STATS_METHOD_VERSION, value: Math.min(1, total) };
}

export interface SimilarityFactorResult {
  method: string;
  version: string;
  value: number;
  meanSquaredDifference: number;
  points: number;
  interpretation: string;
}

/**
 * Moore-style similarity factor f2 = 50 * log10(100 / sqrt(1 + mean((R-T)^2))).
 * The formula is a mathematical comparison of paired profiles; applicability
 * conditions and regulatory acceptance criteria are the caller's responsibility.
 */
export function similarityFactor(reference: readonly number[], test: readonly number[]): SimilarityFactorResult {
  const r = values(reference, 'reference');
  const t = values(test, 'test');
  if (r.length !== t.length) throw new TypeError('profile_length_mismatch');
  const meanSquaredDifference = r.reduce((total, value, index) => total + (value - t[index]!) ** 2, 0) / r.length;
  if (!Number.isFinite(meanSquaredDifference)) throw new TypeError('invalid_profiles');
  return {
    method: 'similarity-factor/moore', version: STATS_METHOD_VERSION,
    value: 50 * Math.log10(100 / Math.sqrt(1 + meanSquaredDifference)),
    meanSquaredDifference, points: r.length,
    interpretation: 'mathematical comparison only; not a regulatory or quality release conclusion',
  };
}
