import type { RunResult } from '../core/types.ts';
import type { ScenarioMetrics } from '../metrics/collector.ts';

/**
 * Version-aware baseline comparison. Functional and performance verdicts are
 * reported independently: a faster run never masks a functional regression.
 * Different environments, scenario versions or adapters are Incomparable
 * instead of being silently ranked.
 */

export type ComparisonVerdict = 'Improved' | 'Regressed' | 'Unchanged' | 'Inconclusive' | 'Incomparable';

export interface BaselineRecord {
  scenarioId: string;
  scenarioVersion: string;
  adapterId: string;
  environment: string;
  metrics: { passRate: number; p95DurationMs: number | null };
  samples: number;
}

export interface ComparisonThresholds {
  /** Minimum samples on both sides before any verdict but Incomparable. */
  minSamples?: number;
  /** Required pass-rate change to call a functional difference. */
  passRateDelta?: number;
  /** Required relative p95 change (fraction). */
  durationRelativeDelta?: number;
  /** Required absolute p95 change in milliseconds. */
  durationAbsoluteMs?: number;
}

export interface ComparisonReport {
  functional: ComparisonVerdict;
  performance: ComparisonVerdict;
  reasons: string[];
}

export const DEFAULT_THRESHOLDS: Readonly<Required<ComparisonThresholds>> = Object.freeze({
  minSamples: 3,
  passRateDelta: 0,
  durationRelativeDelta: 0.1,
  durationAbsoluteMs: 5,
});

const EPSILON = 1e-9;

export function createBaselineRecord(run: RunResult, metrics: ScenarioMetrics, adapterId: string): BaselineRecord {
  if (!run || !metrics || run.scenarioId !== metrics.scenarioId) throw new TypeError('baseline_run_metrics_mismatch');
  return {
    scenarioId: run.scenarioId,
    scenarioVersion: run.scenarioVersion,
    adapterId,
    environment: run.environment,
    metrics: { passRate: metrics.passRate, p95DurationMs: metrics.durations?.p95 ?? null },
    samples: metrics.runs,
  };
}

export function compareBaseline(
  candidate: BaselineRecord,
  baseline: BaselineRecord,
  thresholds: ComparisonThresholds = {},
): ComparisonReport {
  const limits = { ...DEFAULT_THRESHOLDS, ...thresholds };
  for (const [key, value] of Object.entries(limits)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new TypeError('invalid_threshold_' + key);
  }
  const reasons: string[] = [];
  if (candidate.scenarioId !== baseline.scenarioId || candidate.scenarioVersion !== baseline.scenarioVersion) {
    reasons.push('scenario_version_mismatch');
  }
  if (candidate.adapterId !== baseline.adapterId) reasons.push('adapter_mismatch');
  if (candidate.environment !== baseline.environment) reasons.push('environment_mismatch');
  if (reasons.length > 0) return { functional: 'Incomparable', performance: 'Incomparable', reasons };

  const enoughSamples = candidate.samples >= limits.minSamples && baseline.samples >= limits.minSamples;

  let functional: ComparisonVerdict;
  const passDelta = candidate.metrics.passRate - baseline.metrics.passRate;
  if (!enoughSamples) functional = 'Inconclusive';
  else if (passDelta <= -limits.passRateDelta - EPSILON) functional = 'Regressed';
  else if (passDelta >= limits.passRateDelta + EPSILON) functional = 'Improved';
  else functional = 'Unchanged';

  let performance: ComparisonVerdict;
  const candidateP95 = candidate.metrics.p95DurationMs;
  const baselineP95 = baseline.metrics.p95DurationMs;
  if (!enoughSamples || candidateP95 === null || baselineP95 === null) performance = 'Inconclusive';
  else {
    const delta = candidateP95 - baselineP95;
    const relative = Math.abs(delta) / Math.max(1, baselineP95);
    if (Math.abs(delta) < limits.durationAbsoluteMs || relative < limits.durationRelativeDelta) performance = 'Unchanged';
    else performance = delta > 0 ? 'Regressed' : 'Improved';
  }

  if (functional === 'Regressed') reasons.push('functional_regression');
  if (performance === 'Regressed') reasons.push('performance_regression');
  if (functional === 'Inconclusive') reasons.push('insufficient_samples');
  return { functional, performance, reasons };
}
