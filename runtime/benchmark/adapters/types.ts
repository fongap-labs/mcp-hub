import type { Artifacts, BenchmarkMode, BenchmarkScenario, ScenarioStep } from '../core/types.ts';

/** Capabilities are discovered, never guessed from a product name. */
export interface AdapterCapabilities {
  id: string;
  modes: BenchmarkMode[];
  features: string[];
}

export interface AdapterContext {
  scenario: BenchmarkScenario;
  workspace: string;
  signal: AbortSignal;
}

export interface BenchmarkAdapter {
  readonly id: string;
  discoverCapabilities(): Promise<AdapterCapabilities>;
  prepare(context: AdapterContext): Promise<void>;
  execute(step: ScenarioStep, context: AdapterContext): Promise<unknown>;
  collect(context: AdapterContext): Promise<Artifacts>;
  cancel(): Promise<void>;
  cleanup(): Promise<void>;
}
