import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicError, githubPath, summarize } from '../src/github.ts';
import { callGitHubTool } from '../src/services/github/tools.ts';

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
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'rulesets' }), '/repos/acme/demo/rulesets?per_page=50');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'ruleset', number: 5 }), '/repos/acme/demo/rulesets/5');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'branch_protection', ref: 'main' }), '/repos/acme/demo/branches/main/protection');
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'ruleset', number: 0 }), PublicError);
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'releases' }), '/repos/acme/demo/releases?per_page=50');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'release', number: 3 }), '/repos/acme/demo/releases/3');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'release_assets', number: 3 }), '/repos/acme/demo/releases/3/assets?per_page=100');
  assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'release', number: 0 }), PublicError);
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'branches', page: 2 }), '/repos/acme/demo/branches?per_page=50&page=2');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'issues', page: 3 }), '/repos/acme/demo/issues?state=open&per_page=20&page=3');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'branches', page: 0 }), '/repos/acme/demo/branches?per_page=50', 'Invalid page numbers are ignored');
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
  const workflow = summarize('workflow_jobs', {
    total_count: 1,
    jobs: [{
      id: 1, name: 'CI', status: 'completed', conclusion: 'failure',
      steps: [{ name: 'test', conclusion: 'failure' }, { name: 'setup', conclusion: 'success' }],
      runner_logs: 'SECRET',
    }],
  });
  assert.deepEqual(workflow.jobs[0].failed_steps, ['test']);
  assert.ok(!JSON.stringify(workflow).includes('SECRET'), 'Runner logs are never returned');
  const rulesets = summarize('rulesets', [{ id: 1, name: 'main', target: 'branch', enforcement: 'active', bypass_actors: ['SECRET'], updated_at: 'x' }]);
  assert.deepEqual(rulesets[0], { id: 1, name: 'main', target: 'branch', enforcement: 'active', updated_at: 'x' });
  const ruleset = summarize('ruleset', {
    id: 1, name: 'main', target: 'branch', enforcement: 'active',
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'] } },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }], bypass_actors: ['SECRET'],
  });
  assert.equal(ruleset.rule_count, 2);
  assert.deepEqual(ruleset.rules, ['deletion', 'non_fast_forward']);
  assert.ok(!JSON.stringify(ruleset).includes('SECRET'), 'Bypass actors are never returned');
  const protection = summarize('branch_protection', {
    required_status_checks: { strict: true, contexts: ['ci'] },
    required_pull_request_reviews: { required_approving_review_count: 1 },
    enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false }, required_conversation_resolution: { enabled: true },
  });
  assert.equal(protection.required_status_checks.strict, true);
  assert.equal(protection.enforce_admins, true);
  assert.equal(protection.allow_force_pushes, false);
  const releases = summarize('releases', [{
    id: 1, tag_name: 'v1', name: 'One', draft: false, prerelease: false, published_at: 'x',
    html_url: 'u', body: 'SECRET',
    assets: Array.from({ length: 25 }, (_, index) => ({ name: 'a' + index, size: index, download_count: 0, url: 'SECRET' })),
  }]);
  assert.equal(releases[0].tag_name, 'v1');
  assert.equal(releases[0].assets.length, 20, 'Assets per release are bounded');
  assert.ok(!JSON.stringify(releases).includes('SECRET'));
  const release = summarize('release', {
    id: 1, tag_name: 'v1', name: 'One', target_commitish: 'main', draft: false,
    prerelease: false, published_at: 'x', html_url: 'u', body: 'SECRET',
  });
  assert.ok(!JSON.stringify(release).includes('SECRET'), 'Release bodies are never returned');
  const assets = summarize('release_assets', [{
    id: 1, name: 'a.zip', size: 10, download_count: 2, content_type: 'application/zip',
    updated_at: 'x', browser_download_url: 'https://example/a.zip',
  }]);
  assert.deepEqual(Object.keys(assets[0]), ['id', 'name', 'size', 'download_count', 'content_type', 'updated_at']);
});

test('action tool wiring forwards refs and run ids to the fixed API path', async () => {
  const auth = { clientId: 'c', scopes: ['mcp:read'], allowedOwners: ['acme'], allowedResources: ['default'], allowedTools: [], authVersion: 0 };
  const env = {
    MCP_DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) },
    GMC_CONTENT_MODE: 'disabled', GMC_WRITE_MODE: 'disabled',
  };
  // A well-formed target reaches credential lookup instead of failing on path construction.
  await assert.rejects(callGitHubTool('github_compare',
    { owner: 'acme', repo: 'demo', base: 'main', head: 'feature/x' }, env, auth), /No enabled GitHub connection/);
  await assert.rejects(callGitHubTool('github_get_workflow_jobs',
    { owner: 'acme', repo: 'demo', run_id: 42 }, env, auth), /No enabled GitHub connection/);
  // Missing or invalid fields still fail before any lookup.
  await assert.rejects(callGitHubTool('github_compare',
    { owner: 'acme', repo: 'demo', base: 'main' }, env, auth), /Invalid Git ref/);
  await assert.rejects(callGitHubTool('github_get_workflow_jobs',
    { owner: 'acme', repo: 'demo' }, env, auth), /Invalid workflow run id/);
});
