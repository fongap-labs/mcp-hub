import {
  ASSERTION_TYPES, SCENARIO_CATEGORIES,
  type BenchmarkScenario, type ScenarioAssertion,
} from '../core/types.ts';

export interface ValidationIssue { path: string; message: string }
export interface ScenarioValidation { valid: boolean; issues: ValidationIssue[] }

const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.]+)?$/;
const MAX_FIXTURE_BYTES = 262144;
const MAX_STEPS = 200;
const MAX_ASSERTIONS = 100;
const MAX_REPEATS = 10;
const MAX_TIMEOUT_MS = 600000;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeFixturePath(path: string): boolean {
  return path.length > 0 && path.length <= 400 && !path.startsWith('/') && !path.includes('\\') &&
    path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

function assertionIssues(assertion: unknown, index: number): ValidationIssue[] {
  const path = `assertions[${index}]`;
  if (!isObject(assertion)) return [{ path, message: 'must be an object' }];
  const type = assertion.type;
  if (typeof type !== 'string' || !(ASSERTION_TYPES as readonly string[]).includes(type)) {
    return [{ path: path + '.type', message: 'unknown assertion type' }];
  }
  const issues: ValidationIssue[] = [];
  if (type === 'tool_execution_count') {
    if (typeof assertion.path !== 'string' || !assertion.path) issues.push({ path: path + '.path', message: 'tool name required' });
    if (!Number.isSafeInteger(assertion.expected) || (assertion.expected as number) < 0) issues.push({ path: path + '.expected', message: 'non-negative integer required' });
  } else if (type === 'external_model_requests') {
    if (!Number.isSafeInteger(assertion.expected) || (assertion.expected as number) < 0) issues.push({ path: path + '.expected', message: 'non-negative integer required' });
  } else if (type === 'file_exists') {
    if (typeof assertion.path !== 'string' || !safeFixturePath(assertion.path)) issues.push({ path: path + '.path', message: 'relative path required' });
  } else if (type === 'task_status') {
    if (typeof assertion.expected !== 'string' || !assertion.expected) issues.push({ path: path + '.expected', message: 'status string required' });
  } else if (!('value' in assertion)) {
    issues.push({ path: path + '.value', message: 'expected value required' });
  }
  return issues;
}

/** Strict, versioned validation. Unknown fields are rejected so a typo can
 *  never silently disable an assertion. */
export function validateScenario(value: unknown): ScenarioValidation {
  if (!isObject(value)) return { valid: false, issues: [{ path: '$', message: 'scenario must be an object' }] };
  const issues: ValidationIssue[] = [];
  const known = ['schemaVersion', 'id', 'version', 'category', 'requirements', 'input', 'fixtures',
    'steps', 'assertions', 'seed', 'repeats', 'timeoutMs', 'budget', 'cleanup'];
  for (const key of Object.keys(value)) if (!known.includes(key)) issues.push({ path: key, message: 'unknown field' });
  if (value.schemaVersion !== 1) issues.push({ path: 'schemaVersion', message: 'only schema version 1 is supported' });
  if (typeof value.id !== 'string' || !ID.test(value.id)) issues.push({ path: 'id', message: 'invalid id' });
  if (typeof value.version !== 'string' || !VERSION.test(value.version)) issues.push({ path: 'version', message: 'semver required' });
  if (typeof value.category !== 'string' || !(SCENARIO_CATEGORIES as readonly string[]).includes(value.category)) issues.push({ path: 'category', message: 'unknown category' });
  if (!Array.isArray(value.requirements) || !value.requirements.every(requirement => typeof requirement === 'string')) issues.push({ path: 'requirements', message: 'string array required' });
  if (!isObject(value.input) || typeof value.input.task !== 'string' || !value.input.task.trim()) issues.push({ path: 'input.task', message: 'non-empty task required' });
  if (!isObject(value.fixtures)) issues.push({ path: 'fixtures', message: 'object required' });
  else {
    for (const [path, content] of Object.entries(value.fixtures)) {
      if (!safeFixturePath(path)) issues.push({ path: 'fixtures.' + path, message: 'unsafe relative path' });
      if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_FIXTURE_BYTES) issues.push({ path: 'fixtures.' + path, message: 'bounded string required' });
    }
  }
  if (!Array.isArray(value.steps) || value.steps.length === 0 || value.steps.length > MAX_STEPS) issues.push({ path: 'steps', message: '1..' + MAX_STEPS + ' steps required' });
  else value.steps.forEach((step, index) => {
    if (!isObject(step) || typeof step.action !== 'string' || !step.action) issues.push({ path: `steps[${index}].action`, message: 'non-empty action required' });
    if (isObject(step) && step.arguments !== undefined && !isObject(step.arguments)) issues.push({ path: `steps[${index}].arguments`, message: 'object required' });
  });
  if (!Array.isArray(value.assertions) || value.assertions.length === 0 || value.assertions.length > MAX_ASSERTIONS) issues.push({ path: 'assertions', message: '1..' + MAX_ASSERTIONS + ' assertions required' });
  else value.assertions.forEach((assertion, index) => { issues.push(...assertionIssues(assertion, index)); });
  if (!Number.isSafeInteger(value.seed) || (value.seed as number) < 0) issues.push({ path: 'seed', message: 'non-negative integer required' });
  if (!Number.isSafeInteger(value.repeats) || (value.repeats as number) < 1 || (value.repeats as number) > MAX_REPEATS) issues.push({ path: 'repeats', message: '1..' + MAX_REPEATS + ' required' });
  if (!Number.isSafeInteger(value.timeoutMs) || (value.timeoutMs as number) < 1 || (value.timeoutMs as number) > MAX_TIMEOUT_MS) issues.push({ path: 'timeoutMs', message: '1..' + MAX_TIMEOUT_MS + ' required' });
  if (!isObject(value.budget) ||
      !Number.isSafeInteger(value.budget.maxToolCalls) || (value.budget.maxToolCalls as number) < 0 ||
      !Number.isSafeInteger(value.budget.maxExternalModelRequests) || (value.budget.maxExternalModelRequests as number) < 0) {
    issues.push({ path: 'budget', message: 'non-negative integer limits required' });
  }
  if (!['remove', 'retain-on-failure', 'retain-always'].includes(value.cleanup as string)) issues.push({ path: 'cleanup', message: 'unknown cleanup policy' });
  return { valid: issues.length === 0, issues };
}

export function assertScenario(value: unknown): asserts value is BenchmarkScenario {
  const result = validateScenario(value);
  if (!result.valid) {
    const first = result.issues[0]!;
    throw new BenchmarkDefinitionError(`invalid scenario: ${first.path}: ${first.message}`);
  }
}

export class BenchmarkDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BenchmarkDefinitionError';
  }
}

/** Scenario files are JSON; a bad file is a definition error, never a crash. */
export function parseScenario(text: string): BenchmarkScenario {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new BenchmarkDefinitionError('scenario is not valid JSON'); }
  assertScenario(parsed);
  return parsed;
}

export type { ScenarioAssertion };
