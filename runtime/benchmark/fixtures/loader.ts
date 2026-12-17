import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { BenchmarkAdapter } from '../adapters/types.ts';
import { parseScenario } from '../scenarios/schema.ts';
import { runScenario } from '../core/runner.ts';
import type { BenchmarkScenario, RunResult } from '../core/types.ts';

/** Loads scenario JSON files recursively; ids must be unique. */
export function loadFixtureScenarios(directory: string): BenchmarkScenario[] {
  const scenarios: BenchmarkScenario[] = [];
  const seen = new Set<string>();
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (extname(entry.name) !== '.json') continue;
      const scenario = parseScenario(readFileSync(full, 'utf8'));
      if (seen.has(scenario.id)) throw new Error('duplicate_scenario_id:' + scenario.id);
      seen.add(scenario.id);
      scenarios.push(scenario);
    }
  };
  walk(directory);
  return scenarios.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Runs a scenario only when the adapter actually provides its requirements;
 * otherwise reports Blocked with the missing capabilities (never silently
 * skipped and never claimed as passed).
 */
export async function runFixtureScenario(scenario: BenchmarkScenario, adapter: BenchmarkAdapter): Promise<RunResult> {
  const capabilities = await adapter.discoverCapabilities();
  const missing = scenario.requirements.filter(requirement => !capabilities.features.includes(requirement));
  if (missing.length > 0) {
    return {
      scenarioId: scenario.id,
      scenarioVersion: scenario.version,
      category: scenario.category,
      mode: 'direct',
      repeats: scenario.repeats,
      status: 'Blocked',
      results: [{ repeat: 0, status: 'Blocked', durationMs: 0, verdicts: [], error: 'missing:' + missing.join(',') }],
      environment: 'not-executed',
      startedAt: 0,
      finishedAt: 0,
    };
  }
  return runScenario(scenario, adapter);
}
