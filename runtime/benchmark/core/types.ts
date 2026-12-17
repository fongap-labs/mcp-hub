/** Independent benchmark protocol types. The engine is agent-, harness- and
 *  model-agnostic: an adapter supplies execution, a verifier judges artifacts. */

export const BENCHMARK_STATUSES = [
  'Passed', 'Failed', 'Unsupported', 'Blocked', 'NotTested', 'Timeout', 'InfrastructureError',
] as const;
export type BenchmarkStatus = (typeof BENCHMARK_STATUSES)[number];

export const BENCHMARK_MODES = ['direct', 'scripted', 'controlled', 'native'] as const;
export type BenchmarkMode = (typeof BENCHMARK_MODES)[number];

export const SCENARIO_CATEGORIES = ['core', 'regression', 'frontier', 'private'] as const;
export type ScenarioCategory = (typeof SCENARIO_CATEGORIES)[number];

export const ASSERTION_TYPES = [
  'equals', 'contains', 'file_exists', 'tool_execution_count', 'external_model_requests', 'task_status',
] as const;
export type AssertionType = (typeof ASSERTION_TYPES)[number];

export interface ScenarioAssertion {
  type: AssertionType;
  /** Tool name or file path, depending on the assertion type. */
  path?: string;
  /** Expected payload for equals/contains. */
  value?: unknown;
  /** Expected number or status for the remaining types. */
  expected?: number | string;
}

export interface ScenarioStep {
  action: string;
  arguments?: Record<string, unknown>;
}

export interface BenchmarkScenario {
  schemaVersion: 1;
  id: string;
  version: string;
  category: ScenarioCategory;
  requirements: string[];
  input: { task: string; arguments?: Record<string, unknown> };
  fixtures: Record<string, string>;
  steps: ScenarioStep[];
  assertions: ScenarioAssertion[];
  seed: number;
  repeats: number;
  timeoutMs: number;
  budget: { maxToolCalls: number; maxExternalModelRequests: number };
  cleanup: 'remove' | 'retain-on-failure' | 'retain-always';
}

export interface Artifacts {
  output?: unknown;
  files: Record<string, string>;
  toolCalls: Array<{ name: string; arguments: unknown }>;
  externalModelRequests: number;
  status: string;
}

export interface AssertionVerdict {
  passed: boolean;
  detail: string;
}

export interface RepeatResult {
  repeat: number;
  status: BenchmarkStatus;
  durationMs: number;
  verdicts: AssertionVerdict[];
  error?: string;
  retainedWorkspace?: string;
}

export interface RunResult {
  scenarioId: string;
  scenarioVersion: string;
  category: ScenarioCategory;
  mode: BenchmarkMode;
  repeats: number;
  status: BenchmarkStatus;
  results: RepeatResult[];
  environment: string;
  startedAt: number;
  finishedAt: number;
}
