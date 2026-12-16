/**
 * Bounded declarative workflow engine.
 *
 * A workflow is a fixed list of steps with explicit dependencies. The engine
 * never loops, never re-plans and never decides on its own: it validates the
 * graph, runs ready steps in deterministic waves bounded by maxParallel, and
 * stops on failure, cancellation or the overall deadline. Results stay in
 * declaration order.
 */

export interface WorkflowStep {
  id: string;
  toolId: string;
  arguments: Record<string, unknown>;
  dependsOn?: readonly string[];
}

export interface WorkflowLimits {
  maxSteps?: number;
  maxParallel?: number;
  timeoutMs?: number;
}

export interface WorkflowDefinition {
  steps: readonly WorkflowStep[];
  limits?: WorkflowLimits;
}

export interface WorkflowStepResult {
  id: string;
  status: 'completed' | 'failed' | 'skipped';
  value?: unknown;
  error?: string;
}

export interface WorkflowResult {
  status: 'completed' | 'failed' | 'cancelled';
  steps: WorkflowStepResult[];
}

export interface WorkflowContext {
  signal?: AbortSignal;
  now?: () => number;
}

export type WorkflowExecutor = (
  step: WorkflowStep,
  inputs: Readonly<Record<string, unknown>>,
  context: { signal?: AbortSignal },
) => Promise<unknown>;

export const DEFAULT_WORKFLOW_LIMITS: Readonly<Required<WorkflowLimits>> = Object.freeze({
  maxSteps: 50,
  maxParallel: 4,
  timeoutMs: 60000,
});

export class WorkflowDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkflowDefinitionError';
  }
}

function bounded(value: number | undefined, fallback: number, min: number, max: number, label: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < min || resolved > max) throw new WorkflowDefinitionError('invalid_' + label);
  return resolved;
}

function validate(definition: WorkflowDefinition, limits: Required<WorkflowLimits>): WorkflowStep[] {
  if (!definition || !Array.isArray(definition.steps) || definition.steps.length === 0 ||
      definition.steps.length > limits.maxSteps) {
    throw new WorkflowDefinitionError('invalid_steps');
  }
  const ids = new Set<string>();
  for (const step of definition.steps) {
    if (!step || typeof step.id !== 'string' || !step.id || ids.has(step.id) ||
        typeof step.toolId !== 'string' || !step.toolId ||
        !step.arguments || typeof step.arguments !== 'object' || Array.isArray(step.arguments)) {
      throw new WorkflowDefinitionError('invalid_step');
    }
    ids.add(step.id);
  }
  for (const step of definition.steps) {
    for (const dependency of step.dependsOn ?? []) {
      if (!ids.has(dependency)) throw new WorkflowDefinitionError('unknown_dependency');
    }
  }
  // Cycle detection over the declaration graph.
  const visiting = new Set<string>(), visited = new Set<string>();
  const byId = new Map(definition.steps.map(step => [step.id, step]));
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new WorkflowDefinitionError('cyclic_dependency');
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const step of definition.steps) visit(step.id);
  return [...definition.steps];
}

export async function runWorkflow(
  definition: WorkflowDefinition,
  execute: WorkflowExecutor,
  context: WorkflowContext = {},
): Promise<WorkflowResult> {
  const declared = definition?.limits ?? {};
  const limits: Required<WorkflowLimits> = {
    maxSteps: bounded(declared.maxSteps, DEFAULT_WORKFLOW_LIMITS.maxSteps, 1, 100, 'max_steps'),
    maxParallel: bounded(declared.maxParallel, DEFAULT_WORKFLOW_LIMITS.maxParallel, 1, 8, 'max_parallel'),
    timeoutMs: bounded(declared.timeoutMs, DEFAULT_WORKFLOW_LIMITS.timeoutMs, 1, 600000, 'timeout'),
  };
  const steps = validate(definition, limits);
  const now = context.now ?? Date.now;
  const startedAt = now();
  const deadline = AbortSignal.timeout(limits.timeoutMs);
  const signal = context.signal ? AbortSignal.any([context.signal, deadline]) : deadline;

  const results = new Map<string, WorkflowStepResult>();
  let status: WorkflowResult['status'] = 'completed';
  let stopped = false;

  while (results.size < steps.length) {
    if (signal.aborted) { status = 'cancelled'; stopped = true; break; }
    if (now() - startedAt > limits.timeoutMs) { status = 'cancelled'; stopped = true; break; }
    const runnable = steps.filter(step => !results.has(step.id) &&
      (step.dependsOn ?? []).every(dependency => results.get(dependency)?.status === 'completed'));
    if (runnable.length === 0) break; // remaining steps are blocked by failures
    const wave = runnable.slice(0, limits.maxParallel);
    const settled = await Promise.all(wave.map(async step => {
      const inputs: Record<string, unknown> = {};
      for (const dependency of step.dependsOn ?? []) inputs[dependency] = results.get(dependency)?.value;
      try {
        return { id: step.id, status: 'completed' as const, value: await execute(step, inputs, { signal }) };
      } catch (error) {
        return { id: step.id, status: 'failed' as const, error: error instanceof Error ? error.message.slice(0, 200) : 'tool_failed' };
      }
    }));
    for (const entry of settled) results.set(entry.id, entry);
    if (settled.some(entry => entry.status === 'failed')) { status = 'failed'; stopped = true; break; }
    if (signal.aborted || now() - startedAt > limits.timeoutMs) { status = 'cancelled'; stopped = true; break; }
  }

  const ordered: WorkflowStepResult[] = steps.map(step => {
    const result = results.get(step.id);
    if (result) return result;
    if (stopped) return { id: step.id, status: 'skipped' };
    return { id: step.id, status: 'skipped', error: 'not_scheduled' };
  });
  return { status, steps: ordered };
}
