import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicError, githubPath, summarize } from '../src/github.ts';

test('branch, commit and compare paths are fixed to the GitHub API', () => {
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'branches' }), '/repos/acme/demo/branches?per_page=50');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'commit', ref: 'main' }), '/repos/acme/demo/commits/main');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'commit', ref: 'feature/x' }), '/repos/acme/demo/commits/feature/x');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'compare', base: 'main', head: 'feature/x' }), '/repos/acme/demo/compare/main...feature/x');
  for (const ref of ['../etc', 'a/../b', '', 'a b', 'x'.repeat(201)]) {
    assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'commit', ref }), PublicError, ref);
  }
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'compare', base: 'main', head: '../x' }), PublicError);
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'pull_files', number: 7 }), '/repos/acme/demo/pulls/7/files?per_page=100');
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'pull_files', number: 0 }), PublicError);
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'check_runs', ref: 'main' }), '/repos/acme/demo/commits/main/check-runs?per_page=100');
});

test('branch, commit and compare summaries are bounded and structured', () => {
  const branches = summarize('branches', Array.from({ length: 120 }, (_, index) => ({
    name: 'b' + index, commit: { sha: 'a'.repeat(40) }, protected: index === 0,
  })));
  assert.equal(branches.length, 100);
  assert.deepEqual(branches[0], { name: 'b0', sha: 'a'.repeat(40), protected: true });
  const commit = summarize('commit', {
    sha: 'f'.repeat(40), commit: { message: 'msg', author: { name: 'A', date: '2026-01-01' } },
    parents: [{ sha: 'p'.repeat(40) }],
  });
  assert.equal(commit.sha, 'f'.repeat(40));
  assert.equal(commit.message, 'msg');
  assert.equal(commit.author, 'A');
  assert.deepEqual(commit.parents, ['p'.repeat(40)]);
  const compare = summarize('compare', {
    status: 'ahead', ahead_by: 2, behind_by: 0, total_commits: 2,
    commits: [{ sha: '1'.repeat(40), commit: { message: 'one' } }],
    files: [{ filename: 'a.ts', status: 'modified', additions: 1, deletions: 2, changes: 3, patch: 'SECRET' }],
  });
  assert.equal(compare.status, 'ahead');
  assert.equal(compare.files.length, 1);
  assert.equal(compare.files[0].filename, 'a.ts');
  assert.ok(!JSON.stringify(compare).includes('SECRET'), 'Patches are never returned');
  const files = summarize('pull_files', Array.from({ length: 120 }, (_, index) => ({
    filename: 'f' + index, status: 'modified', additions: 1, deletions: 1, changes: 2, patch: 'SECRET',
  })));
  assert.equal(files.length, 100);
  assert.deepEqual(Object.keys(files[0]), ['filename', 'status', 'additions', 'deletions', 'changes', 'previous_filename']);
  assert.ok(!JSON.stringify(files).includes('SECRET'), 'PR file patches are never returned');
  const checks = summarize('check_runs', {
    total_count: 2,
    check_runs: [
      { name: 'CI', status: 'completed', conclusion: 'success', html_url: 'https://example/1', output: { text: 'SECRET' } },
      { name: 'Gov', status: 'in_progress', conclusion: null, html_url: 'https://example/2' },
    ],
  });
  assert.equal(checks.total_count, 2);
  assert.deepEqual(checks.check_runs.map(run => run.name), ['CI', 'Gov']);
  assert.deepEqual(Object.keys(checks.check_runs[0]),
    ['name', 'status', 'conclusion', 'started_at', 'completed_at', 'html_url']);
  assert.ok(!JSON.stringify(checks).includes('SECRET'), 'Check output text is never returned');
});
