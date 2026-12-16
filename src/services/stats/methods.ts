import { STATS_METHOD_VERSION } from './engine.ts';

/**
 * Professional method descriptors: every computation states its method,
 * version, applicability, input requirements, precision and limitations.
 * A result is never presented as a regulatory, medical or quality conclusion.
 */
export interface ProfessionalMethodDescriptor {
  methodId: string;
  version: string;
  description: string;
  applicability: readonly string[];
  inputRequirements: readonly string[];
  precision: { significantDigits: number; numericTolerance: number };
  limitations: readonly string[];
  referenceValidation: string;
}

export const STATS_METHODS: readonly ProfessionalMethodDescriptor[] = Object.freeze([
  Object.freeze({
    methodId: 'descriptive/linear-quantile',
    version: STATS_METHOD_VERSION,
    description: 'Descriptive statistics with R-7 (linear interpolation) quantiles.',
    applicability: ['Finite numeric samples of 1 to 1000 values'],
    inputRequirements: ['values: array of finite numbers'],
    precision: { significantDigits: 15, numericTolerance: 1e-12 },
    limitations: [
      'Sample variance and standard deviation are undefined for a single value',
      'Quartiles follow the R-7 definition; other definitions give different values',
    ],
    referenceValidation: '[1,2,3,4]: mean 2.5, q1 1.75, q3 3.25, sample variance 5/3',
  }),
  Object.freeze({
    methodId: 'probability/normal-cdf',
    version: STATS_METHOD_VERSION,
    description: 'Normal cumulative probability P(X <= x).',
    applicability: ['Standard deviation greater than zero'],
    inputRequirements: ['x: finite number', 'mean: finite number (default 0)', 'standard_deviation: number > 0 (default 1)'],
    precision: { significantDigits: 7, numericTolerance: 1.5e-7 },
    limitations: [
      'CDF uses the Abramowitz-Stegun 7.1.26 erf approximation; absolute error below 1.5e-7',
    ],
    referenceValidation: 'Phi(1) = 0.8413447460685429 +/- 1e-6',
  }),
  Object.freeze({
    methodId: 'probability/binomial-pmf',
    version: STATS_METHOD_VERSION,
    description: 'Binomial point probability (and cumulative sum when requested).',
    applicability: ['0 <= k <= n', 'n between 1 and 10000', '0 <= p <= 1'],
    inputRequirements: ['k: integer', 'n: integer', 'p: probability', 'cumulative: boolean (optional)'],
    precision: { significantDigits: 12, numericTolerance: 1e-12 },
    limitations: [
      'Computed from log-factorials; very small probabilities may underflow to zero',
      'The cumulative variant sums point probabilities and is capped at 1',
    ],
    referenceValidation: 'P(X=2; n=5, p=0.5) = 0.3125; CDF = 0.5',
  }),
  Object.freeze({
    methodId: 'similarity-factor/moore',
    version: STATS_METHOD_VERSION,
    description: 'Similarity factor f2 = 50 * log10(100 / sqrt(1 + mean((R-T)^2))).',
    applicability: ['Paired reference and test profiles of equal length'],
    inputRequirements: ['reference: array of finite numbers', 'test: array of finite numbers', 'Equal lengths'],
    precision: { significantDigits: 15, numericTolerance: 1e-9 },
    limitations: [
      'Mathematical comparison only; not a regulatory, medical or quality release conclusion',
      'Applicability conditions and acceptance criteria are the responsibility of the caller',
    ],
    referenceValidation: 'Identical profiles = 100; mean squared difference 1 = 92.47425010840047',
  }),
]);

export function methodDescriptor(methodId: string): ProfessionalMethodDescriptor | undefined {
  return STATS_METHODS.find(descriptor => descriptor.methodId === methodId);
}
