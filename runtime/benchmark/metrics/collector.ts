import type { RunResult } from '../core/types.ts';
import { passAtK, passPowerK, summarizeSamples, type SampleSummary } from './index.ts';

/**
 * Aggregates real run samples. Metrics this engine does not measure (tokens,
 * cost, CPU, memory) are reported as unavailable strings, never as zero.
 */
export interface ScenarioMetrics {
  scenarioId: string;
  runs: number;
  passed: number;
  failed: number;
  passRate: number;
  firstPass: boolean;
  durations: SampleSummary | null;
  passAtK: Record<string, number>;
  passPowerK: Record<string, number>;
  unavailable: string[];
}

const UNAVAILABLE = Object.freeze(['tokenCount', 'cost', 'cpuMs', 'memoryMb']);

export function collectScenarioMetrics(result: RunResult): ScenarioMetrics {
  const repeats = result.results;
  const runs = repeats.length;
  const passed = repeats.filter(repeat => repeat.status === 'Passed').length;
  const durations = summarizeSamples(repeats.map(repeat => repeat.durationMs));
  const kValues = runs >= 2 ? [1, Math.min(2, runs)] : [];
  return {
    scenarioId: result.scenarioId,
    runs,
    passed,
    failed: runs - passed,
    passRate: runs === 0 ? 0 : passed / runs,
    firstPass: repeats[0]?.status === 'Passed',
    durations,
    passAtK: Object.fromEntries(kValues.map(k => ['k' + k, passAtK(passed, runs, k)])),
    passPowerK: Object.fromEntries(kValues.map(k => ['k' + k, passPowerK(passed, runs, k)])),
    unavailable: [...UNAVAILABLE],
  };
}

export interface AggregateSummary {
  scenarios: ScenarioMetrics[];
  totals: {
    runs: number;
    passed: number;
    passRate: number;
    durations: SampleSummary | null;
    unavailable: string[];
  };
}

export function aggregateRuns(results: readonly RunResult[]): AggregateSummary {
  const scenarios = results.map(collectScenarioMetrics);
  const allRepeats = results.flatMap(result => result.results);
  const runs = allRepeats.length;
  const passed = allRepeats.filter(repeat => repeat.status === 'Passed').length;
  return {
    scenarios,
    totals: {
      runs,
      passed,
      passRate: runs === 0 ? 0 : passed / runs,
      durations: summarizeSamples(allRepeats.map(repeat => repeat.durationMs)),
      unavailable: [...UNAVAILABLE],
    },
  };
}
