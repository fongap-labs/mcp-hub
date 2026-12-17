import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditLedger, renderAudit } from '../scripts/audit-refactor-progress.mjs';

const task = (taskId, status, extra = {}) => ({
  taskId, stageId: taskId.split('-')[0], objective: 'x', status, ...extra,
});
const ledger = tasks => ({
  summary: {
    total: tasks.length,
    completed: tasks.filter(entry => entry.status === 'completed').length,
    verified: 0,
    inProgress: tasks.filter(entry => entry.status === 'in_progress').length,
    blocked: tasks.filter(entry => entry.status === 'blocked').length,
    pending: tasks.filter(entry => entry.status === 'pending').length,
    regression: 0,
    awaitingReview: tasks.filter(entry => entry.status === 'awaiting_review').length,
  },
  tasks,
});

test('a consistent ledger passes and groups tasks per stage', () => {
  const data = ledger([
    task('S01-01', 'completed', { verificationCommit: 'abc1234' }),
    task('S01-02', 'pending'),
    task('S02-01', 'blocked', { blockers: ['external'] }),
  ]);
  const audit = auditLedger(data);
  assert.equal(audit.ok, true, JSON.stringify(audit.issues));
  assert.equal(audit.stages['S01'].total, 2);
  assert.equal(audit.stages['S01'].completed, 1);
  assert.equal(audit.stages['S02'].blocked, 1);
  const markdown = renderAudit(data, audit.stages);
  assert.match(markdown, /\| S01 \| 2 \| 1 \|/);
});

test('inconsistencies are reported with their path', () => {
  const duplicate = ledger([task('S01-01', 'pending'), task('S01-01', 'pending')]);
  assert.ok(auditLedger(duplicate).issues.some(issue => /duplicate/.test(issue.message)));
  const mismatch = ledger([task('S01-01', 'pending')]);
  mismatch.summary.pending = 5;
  assert.ok(auditLedger(mismatch).issues.some(issue => issue.path === 'summary.pending'));
  const unverified = ledger([task('S01-01', 'completed')]);
  assert.ok(auditLedger(unverified).issues.some(issue => /verification/.test(issue.message)));
  const blocked = ledger([task('S01-01', 'blocked')]);
  assert.ok(auditLedger(blocked).issues.some(issue => /blocked without/.test(issue.message)));
  const badStage = ledger([task('S01-01', 'pending', { stageId: 'S02' })]);
  assert.ok(auditLedger(badStage).issues.some(issue => /does not match/.test(issue.message)));
  assert.equal(auditLedger(null).ok, false);
});

test('the repository ledger is consistent', () => {
  const data = JSON.parse(readFileSync(new URL('../docs/refactor/progress.json', import.meta.url), 'utf8'));
  const audit = auditLedger(data);
  assert.equal(audit.ok, true, JSON.stringify(audit.issues.slice(0, 5)));
});
