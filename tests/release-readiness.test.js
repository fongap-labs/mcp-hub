import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReleaseState } from '../scripts/release-check.mjs';

const packageJson = (overrides = {}) => ({
  version: '0.1.0',
  scripts: { test: 'node --test', deploy: 'wrangler deploy' },
  ...overrides,
});

test('a consistent release state passes', () => {
  const result = checkReleaseState({
    packageJson: packageJson(),
    workflows: ['notify-action-worker.yml'],
    channels: ['Stable', 'Beta'],
  });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.equal(result.version, '0.1.0');
});

test('implicit versioning or source-owned deployment fails', () => {
  assert.ok(checkReleaseState({ packageJson: packageJson({ version: 'latest' }) }).issues.includes('invalid_version'));
  assert.ok(checkReleaseState({ packageJson: packageJson({ scripts: { version: 'npm version patch' } }) })
    .issues.some(issue => issue.startsWith('automatic_versioning:')));
  assert.ok(checkReleaseState({ packageJson: packageJson(), workflows: ['deploy.yml'] })
    .issues.some(issue => issue.startsWith('source_owned_deployment:')));
  assert.ok(checkReleaseState({ packageJson: packageJson(), channels: ['Nightly'] }).issues.includes('unknown_channel:Nightly'));
});
