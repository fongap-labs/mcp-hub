import type { AdapterContext, BenchmarkAdapter } from '../adapters/types.ts';
import { BenchmarkDefinitionError, validateScenario } from '../scenarios/schema.ts';
import { verifyAssertions } from '../verifiers/index.ts';
import type { BenchmarkMode, BenchmarkScenario, BenchmarkStatus, RepeatResult, RunResult } from './types.ts';

export interface RunOptions {
  mode?: BenchmarkMode;
  now?: () => number;
}

class TimeoutSignal extends Error {
  constructor() { super('timeout'); this.name = 'TimeoutSignal'; }
}

function abortRejection(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new TimeoutSignal());
    else signal.addEventListener('abort', () => reject(new TimeoutSignal()), { once: true });
  });
}

const SEVERITY: readonly BenchmarkStatus[] = [
  'Passed', 'Unsupported', 'NotTested', 'Failed', 'Timeout', 'InfrastructureError', 'Blocked',
];

function worse(current: BenchmarkStatus, next: BenchmarkStatus): BenchmarkStatus {
  return SEVERITY.indexOf(next) > SEVERITY.indexOf(current) ? next : current;
}

/** Environment fingerprint recorded with every run so results from different
 *  machines are never silently compared. */
export function environmentFingerprint(): string {
  return `node-${process.version} ${process.platform}-${process.arch}`;
}

export async function runScenario(
  scenario: BenchmarkScenario,
  adapter: BenchmarkAdapter,
  options: RunOptions = {},
): Promise<RunResult> {
  const validation = validateScenario(scenario);
  if (!validation.valid) {
    const first = validation.issues[0]!;
    throw new BenchmarkDefinitionError(`invalid scenario: ${first.path}: ${first.message}`);
  }
  if (!adapter || typeof adapter.execute !== 'function' || typeof adapter.cleanup !== 'function') {
    throw new TypeError('benchmark_adapter_required');
  }
  if (scenario.steps.length > scenario.budget.maxToolCalls) {
    throw new BenchmarkDefinitionError('scenario exceeds its tool call budget');
  }
  const mode = options.mode ?? 'direct';
  const now = options.now ?? Date.now;
  const startedAt = now();
  const capabilities = await adapter.discoverCapabilities();
  if (!capabilities.modes.includes(mode)) {
    return {
      scenarioId: scenario.id, scenarioVersion: scenario.version, category: scenario.category, mode,
      repeats: scenario.repeats, status: 'Unsupported', results: [],
      environment: environmentFingerprint(), startedAt, finishedAt: now(),
    };
  }
  const results: RepeatResult[] = [];
  let status: BenchmarkStatus = 'Passed';
  for (let repeat = 1; repeat <= scenario.repeats; repeat += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), scenario.timeoutMs);
    const context: AdapterContext = { scenario, workspace: '', signal: controller.signal };
    const started = now();
    let result: RepeatResult;
    try {
      await adapter.prepare(context);
      for (const step of scenario.steps) {
        if (controller.signal.aborted) throw new TimeoutSignal();
        await Promise.race([adapter.execute(step, context), abortRejection(controller.signal)]);
      }
      const artifacts = await adapter.collect(context);
      const verdicts = verifyAssertions(scenario.assertions, artifacts);
      result = {
        repeat,
        status: verdicts.every(verdict => verdict.passed) ? 'Passed' : 'Failed',
        durationMs: now() - started,
        verdicts,
      };
    } catch (error) {
      result = controller.signal.aborted
        ? { repeat, status: 'Timeout', durationMs: now() - started, verdicts: [], error: 'timeout' }
        : {
          repeat, status: 'InfrastructureError', durationMs: now() - started, verdicts: [],
          error: error instanceof Error ? error.message.slice(0, 200) : 'adapter_error',
        };
    } finally {
      clearTimeout(timer);
    }
    const retain = scenario.cleanup === 'retain-always' ||
      (scenario.cleanup === 'retain-on-failure' && result.status !== 'Passed');
    if (retain) result.retainedWorkspace = context.workspace;
    else await adapter.cleanup();
    results.push(result);
    status = worse(status, result.status);
  }
  return {
    scenarioId: scenario.id, scenarioVersion: scenario.version, category: scenario.category, mode,
    repeats: scenario.repeats, status, results,
    environment: environmentFingerprint(), startedAt, finishedAt: now(),
  };
}
