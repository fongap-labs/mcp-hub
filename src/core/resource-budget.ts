/**
 * Cloudflare Free resource envelope, kept in one place instead of scattering
 * platform limits across business modules.
 *
 * Reference values are planning inputs: they MUST be revalidated at deployment
 * against the official Cloudflare limits and the actual account configuration.
 * A shared account also includes other projects' consumption.
 */

export interface ResourceBudget {
  workersRequestsPerDay: number;
  httpCpuMsPerRequest: number;
  memoryMb: number;
  subrequestsPerRequest: number;
  concurrentConnections: number;
  d1ReadRowsPerDay: number;
  d1WriteRowsPerDay: number;
  d1DatabaseMb: number;
  d1TotalStorageGb: number;
  queuesOperationsPerDay: number;
}

export const RESOURCE_BUDGET_KEYS = Object.freeze([
  'workersRequestsPerDay', 'httpCpuMsPerRequest', 'memoryMb', 'subrequestsPerRequest',
  'concurrentConnections', 'd1ReadRowsPerDay', 'd1WriteRowsPerDay', 'd1DatabaseMb',
  'd1TotalStorageGb', 'queuesOperationsPerDay',
] as const);

export type ResourceBudgetKey = keyof ResourceBudget;

/** Planning reference for the Free plan; never a guarantee of capacity. */
export const DEFAULT_RESOURCE_BUDGET: ResourceBudget = Object.freeze({
  workersRequestsPerDay: 100000,
  httpCpuMsPerRequest: 10,
  memoryMb: 128,
  subrequestsPerRequest: 50,
  concurrentConnections: 6,
  d1ReadRowsPerDay: 5000000,
  d1WriteRowsPerDay: 100000,
  d1DatabaseMb: 500,
  d1TotalStorageGb: 5,
  queuesOperationsPerDay: 10000,
});

/** Design targets kept below the hard platform limits. */
export const DESIGN_TARGETS = Object.freeze({
  httpCpuP95Ms: 5,
  memoryPeakMb: 64,
  subrequests: 20,
  dailyUtilization: 0.7,
});

export type BudgetLevel = 'normal' | 'warning' | 'critical' | 'exhausted';

export const BUDGET_WARNING_RATIO = 0.7;
export const BUDGET_CRITICAL_RATIO = 0.9;

export type ResourceUsage = Partial<Record<ResourceBudgetKey, number>>;

export interface BudgetReading {
  used: number;
  limit: number;
  ratio: number;
  level: BudgetLevel;
}

export function budgetLevel(used: number, limit: number): BudgetLevel {
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) throw new TypeError('invalid_budget_usage');
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new TypeError('invalid_budget_limit');
  const ratio = used / limit;
  if (ratio >= 1) return 'exhausted';
  if (ratio >= BUDGET_CRITICAL_RATIO) return 'critical';
  if (ratio >= BUDGET_WARNING_RATIO) return 'warning';
  return 'normal';
}

export function assertResourceBudget(value: unknown): asserts value is ResourceBudget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('invalid_resource_budget');
  const record = value as Record<string, unknown>;
  for (const key of RESOURCE_BUDGET_KEYS) {
    const limit = record[key];
    if (!Number.isSafeInteger(limit) || (limit as number) <= 0) throw new TypeError('invalid_resource_budget_' + key);
  }
}

/** Reads every dimension, defaulting unmeasured usage to zero. */
export function evaluateBudget(usage: ResourceUsage = {},
  budget: ResourceBudget = DEFAULT_RESOURCE_BUDGET): Record<ResourceBudgetKey, BudgetReading> {
  assertResourceBudget(budget);
  const readings = {} as Record<ResourceBudgetKey, BudgetReading>;
  for (const key of RESOURCE_BUDGET_KEYS) {
    const limit = budget[key];
    const used = usage[key] ?? 0;
    readings[key] = { used, limit, ratio: used / limit, level: budgetLevel(used, limit) };
  }
  return readings;
}

/**
 * Admission policy under pressure. Control operations (identity, authorization,
 * administration) survive longer than background work, which is paused before
 * the hard limit is reached.
 */
export function admitsWork(readings: Record<ResourceBudgetKey, BudgetReading>,
  priority: 'control' | 'background'): boolean {
  const requests = readings.workersRequestsPerDay.level;
  if (priority === 'control') return requests !== 'exhausted';
  return requests === 'normal' || requests === 'warning';
}
