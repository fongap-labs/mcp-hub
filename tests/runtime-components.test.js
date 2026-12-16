import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRuntimeComponents } from '../runtime/start-trusted-runtime.ts';
import { createClaudeCodeExecutor } from '../runtime/claude-code-executor.ts';
import { createGitWorktreePreparer } from '../runtime/git-worktree-preparer.ts';
import { createAuthorizedTaskProducer } from '../runtime/authorized-task-producer.ts';
import { createAuthorizedGithubDelivery } from '../runtime/github-pr-delivery.mjs';

test('runtime components default to the shipped implementations', () => {
  const defaults = resolveRuntimeComponents();
  assert.equal(defaults.createExecutor, createClaudeCodeExecutor);
  assert.equal(defaults.createWorkspacePreparer, createGitWorktreePreparer);
  assert.equal(defaults.createTaskProducer, createAuthorizedTaskProducer);
  assert.equal(defaults.createTaskDelivery, createAuthorizedGithubDelivery);
});

test('a trusted environment can replace one component without touching the entrypoint', () => {
  const fakeExecutor = () => ({ execute: async () => ({}) });
  const resolved = resolveRuntimeComponents({ createExecutor: fakeExecutor });
  assert.equal(resolved.createExecutor, fakeExecutor);
  assert.equal(resolved.createTaskProducer, createAuthorizedTaskProducer, 'Other components keep their defaults');
});
