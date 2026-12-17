/**
 * Metrics are computed from real samples only. An empty sample set yields
 * `null` (reported as unavailable), never zero.
 */

export function percentile(values: readonly number[], p: number): number | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (!values.every(value => typeof value === 'number' && Number.isFinite(value))) throw new TypeError('invalid_samples');
  if (typeof p !== 'number' || !(p > 0) || p > 100) throw new TypeError('invalid_percentile');
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1]!;
}

export interface SampleSummary {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export function summarizeSamples(values: readonly number[]): SampleSummary | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0]!,
    p50: percentile(sorted, 50)!,
    p95: percentile(sorted, 95)!,
    p99: percentile(sorted, 99)!,
    max: sorted[sorted.length - 1]!,
  };
}

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let index = 0; index < k; index += 1) value = (value * (n - index)) / (index + 1);
  return value;
}

function validateK(passes: number, samples: number, k: number): void {
  if (!Number.isSafeInteger(samples) || samples < 1) throw new TypeError('invalid_samples');
  if (!Number.isSafeInteger(passes) || passes < 0 || passes > samples) throw new TypeError('invalid_passes');
  if (!Number.isSafeInteger(k) || k < 1 || k > samples) throw new TypeError('invalid_k');
}

/** Unbiased Pass@k: probability that at least one of k samples passes. */
export function passAtK(passes: number, samples: number, k: number): number {
  validateK(passes, samples, k);
  if (samples - passes < k) return 1;
  return 1 - choose(samples - passes, k) / choose(samples, k);
}

/** Pass^k: probability that all k samples pass (consistency under repetition). */
export function passPowerK(passes: number, samples: number, k: number): number {
  validateK(passes, samples, k);
  if (passes < k) return 0;
  return choose(passes, k) / choose(samples, k);
}
