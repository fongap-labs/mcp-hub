/**
 * Synthetic industry rule used to demonstrate the private-skill boundary.
 * It is intentionally public test data, not a real regulatory, medical or
 * quality criterion.
 */

export const SYNTHETIC_RULE_ID = 'synthetic.profile-band';
export const SYNTHETIC_RULE_VERSION = '1.0.0';

export interface SyntheticEvaluation {
  ruleId: string;
  ruleVersion: string;
  score: number;
  classification: 'pass' | 'review' | 'fail';
  basis: string;
}

const PASS_BAND = 85;
const REVIEW_BAND = 70;

export function evaluateSyntheticProfile(profile: readonly number[]): SyntheticEvaluation {
  if (!Array.isArray(profile) || profile.length === 0 || profile.length > 1000 ||
      !profile.every(value => typeof value === 'number' && Number.isFinite(value))) {
    throw new TypeError('invalid_profile');
  }
  const mean = profile.reduce((total, value) => total + value, 0) / profile.length;
  const score = Math.round(mean * 1000) / 1000;
  const classification = score >= PASS_BAND ? 'pass' : score >= REVIEW_BAND ? 'review' : 'fail';
  return {
    ruleId: SYNTHETIC_RULE_ID,
    ruleVersion: SYNTHETIC_RULE_VERSION,
    score,
    classification,
    basis: 'synthetic band rule for demonstration; not a regulatory or quality criterion',
  };
}
