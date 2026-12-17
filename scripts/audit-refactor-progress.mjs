/* Refactor ledger audit: consistency of the machine-readable state.
   Run: node scripts/audit-refactor-progress.mjs [--check|--write] */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const LEDGER = 'docs/refactor/progress.json';
const TARGET = 'docs/refactor/ACCEPTANCE_AUDIT.md';
const STATUSES = ['pending', 'in_progress', 'awaiting_review', 'completed', 'verified', 'blocked', 'regression'];
const SUMMARY_KEY = {
  pending: 'pending', in_progress: 'inProgress', awaiting_review: 'awaitingReview',
  completed: 'completed', verified: 'verified', blocked: 'blocked', regression: 'regression',
};

/** Validates one ledger object and groups tasks per stage. */
export function auditLedger(data) {
  const issues = [];
  if (!data || typeof data !== 'object' || !Array.isArray(data.tasks)) {
    return { ok: false, issues: [{ path: '$', message: 'tasks must be an array' }], stages: {} };
  }
  const tasks = data.tasks;
  const seen = new Set();
  const stages = {};
  for (const [index, task] of tasks.entries()) {
    const path = `tasks[${index}]`;
    for (const field of ['taskId', 'stageId', 'objective', 'status']) {
      if (typeof task[field] !== 'string' || !task[field]) issues.push({ path: `${path}.${field}`, message: 'required' });
    }
    if (seen.has(task.taskId)) issues.push({ path: `${path}.taskId`, message: 'duplicate ' + task.taskId });
    seen.add(task.taskId);
    if (!task.taskId.startsWith(task.stageId + '-')) issues.push({ path: `${path}.stageId`, message: 'does not match taskId' });
    if (!STATUSES.includes(task.status)) issues.push({ path: `${path}.status`, message: 'unknown ' + task.status });
    if (task.status === 'completed' && !task.verificationCommit) {
      issues.push({ path: `${path}.verificationCommit`, message: 'completed without verification' });
    }
    if (task.status === 'blocked' && (!Array.isArray(task.blockers) || task.blockers.length === 0)) {
      issues.push({ path: `${path}.blockers`, message: 'blocked without a reason' });
    }
    const stage = stages[task.stageId] ??= { total: 0 };
    stage.total += 1;
    stage[task.status] = (stage[task.status] ?? 0) + 1;
  }
  if (!data.summary || typeof data.summary !== 'object') {
    issues.push({ path: 'summary', message: 'required' });
  } else {
    if (data.summary.total !== tasks.length) issues.push({ path: 'summary.total', message: `expected ${tasks.length}, found ${data.summary.total}` });
    for (const status of STATUSES) {
      const actual = tasks.filter(task => task.status === status).length;
      const found = data.summary[SUMMARY_KEY[status]];
      if ((found ?? 0) !== actual) issues.push({ path: 'summary.' + SUMMARY_KEY[status], message: `expected ${actual}, found ${found}` });
    }
  }
  return { ok: issues.length === 0, issues, stages };
}

export function renderAudit(data, stages) {
  const lines = [
    '# 重构验收审计（S14-01）',
    '',
    '由 `scripts/audit-refactor-progress.mjs` 从 `docs/refactor/progress.json` 生成；不手工维护。',
    '',
    `- 台账总数：${data.tasks.length}`,
    `- 基线 Commit：${data.baseCommit ?? 'unknown'}`,
    `- 生成时间：${data.generatedAt ?? 'unknown'}`,
    '',
    '| 阶段 | 总数 | 已完成 | 待审核 | 进行中 | 受阻 | 待执行 |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const stageId of Object.keys(stages).sort()) {
    const stage = stages[stageId];
    lines.push(`| ${stageId} | ${stage.total} | ${stage.completed ?? 0} | ${stage.awaiting_review ?? 0} | ${stage.in_progress ?? 0} | ${stage.blocked ?? 0} | ${stage.pending ?? 0} |`);
  }
  lines.push('', '## 说明', '', '- 本审计只核对台账状态的一致性，不代表外部部署、真实 Agent 或私有节点验收已完成。');
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const data = JSON.parse(readFileSync(LEDGER, 'utf8'));
  const audit = auditLedger(data);
  for (const issue of audit.issues) console.error(`${issue.path}: ${issue.message}`);
  if (!audit.ok) process.exitCode = 1;
  else console.log(`ledger consistent: ${data.tasks.length} tasks`);
  if (process.argv.includes('--write')) {
    writeFileSync(TARGET, renderAudit(data, audit.stages));
    console.log(`wrote ${TARGET}`);
  }
}
