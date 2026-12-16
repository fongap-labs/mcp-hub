import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RESOURCE_BUDGET, DESIGN_TARGETS, RESOURCE_BUDGET_KEYS, admitsWork,
  assertResourceBudget, budgetLevel, evaluateBudget,
} from '../src/core/resource-budget.ts';

test('the default budget is complete and internally consistent', () => {
  assert.doesNotThrow(() => assertResourceBudget(DEFAULT_RESOURCE_BUDGET));
  assert.equal(RESOURCE_BUDGET_KEYS.length, 10);
  assert.ok(DESIGN_TARGETS.httpCpuP95Ms < DEFAULT_RESOURCE_BUDGET.httpCpuMsPerRequest);
  assert.ok(DESIGN_TARGETS.memoryPeakMb < DEFAULT_RESOURCE_BUDGET.memoryMb);
  assert.ok(DESIGN_TARGETS.subrequests < DEFAULT_RESOURCE_BUDGET.subrequestsPerRequest);
  assert.ok(DESIGN_TARGETS.dailyUtilization < 1);
});

test('invalid budgets fail closed', () => {
  assert.throws(() => assertResourceBudget(null), /invalid_resource_budget/);
  assert.throws(() => assertResourceBudget({ ...DEFAULT_RESOURCE_BUDGET, memoryMb: 0 }), /invalid_resource_budget_memoryMb/);
  assert.throws(() => assertResourceBudget({ ...DEFAULT_RESOURCE_BUDGET, d1ReadRowsPerDay: 1.5 }), /invalid_resource_budget_d1ReadRowsPerDay/);
  assert.throws(() => assertResourceBudget({ ...DEFAULT_RESOURCE_BUDGET, queuesOperationsPerDay: '100' }), /invalid_resource_budget_queuesOperationsPerDay/);
});

test('levels follow the configured thresholds', () => {
  assert.equal(budgetLevel(0, 100), 'normal');
  assert.equal(budgetLevel(69, 100), 'normal');
  assert.equal(budgetLevel(70, 100), 'warning');
  assert.equal(budgetLevel(90, 100), 'critical');
  assert.equal(budgetLevel(100, 100), 'exhausted');
  assert.equal(budgetLevel(120, 100), 'exhausted');
  assert.throws(() => budgetLevel(-1, 100), /invalid_budget_usage/);
  assert.throws(() => budgetLevel(1, 0), /invalid_budget_limit/);
});

test('evaluation covers every dimension and defaults to zero', () => {
  const readings = evaluateBudget({ workersRequestsPerDay: 70000 });
  assert.equal(Object.keys(readings).length, 10);
  assert.equal(readings.workersRequestsPerDay.level, 'warning');
  assert.equal(readings.d1ReadRowsPerDay.used, 0);
  assert.equal(readings.d1ReadRowsPerDay.level, 'normal');
});

test('control operations outlive background work under pressure', () => {
  const critical = evaluateBudget({ workersRequestsPerDay: 95000 });
  assert.equal(admitsWork(critical, 'control'), true);
  assert.equal(admitsWork(critical, 'background'), false);
  const exhausted = evaluateBudget({ workersRequestsPerDay: 100000 });
  assert.equal(admitsWork(exhausted, 'control'), false);
  const normal = evaluateBudget();
  assert.equal(admitsWork(normal, 'background'), true);
});
