import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../src/github.ts';

test('a red PR is diagnosable from bounded metadata alone', () => {
  // 1. Gate status: which required check is red?
  const checks = summarize('check_runs', {
    total_count: 2,
    check_runs: [
      { name: 'CI Evidence', status: 'completed', conclusion: 'fail', html_url: 'https://example/ci' },
      { name: 'PR Governance', status: 'completed', conclusion: 'success' },
    ],
  });
  const failingChecks = checks.check_runs.filter(run => run.conclusion === 'fail');
  assert.deepEqual(failingChecks.map(run => run.name), ['CI Evidence']);
  assert.equal(failingChecks[0].html_url, 'https://example/ci');

  // 2. Locate the workflow run for the branch.
  const runs = summarize('workflow_runs', {
    total_count: 1,
    workflow_runs: [{
      id: 42, name: 'Central CI', head_branch: 'main', head_sha: 'a'.repeat(40),
      status: 'completed', conclusion: 'failure', html_url: 'https://example/run', created_at: 'x',
    }],
  });
  assert.equal(runs.workflow_runs[0].conclusion, 'failure');
  assert.equal(runs.workflow_runs[0].id, 42);

  // 3. Locate the failed job and the exact failing step.
  const jobs = summarize('workflow_jobs', {
    total_count: 2,
    jobs: [
      { id: 1, name: 'Linux', status: 'completed', conclusion: 'failure', steps: [{ name: 'Run trusted Linux CI', conclusion: 'failure' }, { name: 'Checkout', conclusion: 'success' }] },
      { id: 2, name: 'Security', status: 'completed', conclusion: 'success', steps: [] },
    ],
  });
  const failedJobs = jobs.jobs.filter(job => job.conclusion === 'failure');
  assert.deepEqual(failedJobs.map(job => job.name), ['Linux']);
  assert.deepEqual(failedJobs[0].failed_steps, ['Run trusted Linux CI']);

  // 4. Narrow the change set without reading patches.
  const compare = summarize('compare', {
    status: 'ahead', ahead_by: 1, behind_by: 0, total_commits: 1,
    commits: [{ sha: 'b'.repeat(40), commit: { message: 'fix: thing' } }],
    files: [{ filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 2, changes: 3, patch: 'SECRET' }],
  });
  assert.equal(compare.ahead_by, 1);
  assert.deepEqual(compare.files.map(file => file.filename), ['src/a.ts']);

  // The whole diagnosis never carries logs, patches or secrets.
  assert.ok(!JSON.stringify([checks, runs, jobs, compare]).includes('SECRET'));
});
