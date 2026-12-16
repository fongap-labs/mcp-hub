import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicError, githubPath, summarize } from '../src/github.ts';

test('directory paths stay on the fixed GitHub API', () => {
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'directory' }), '/repos/acme/demo/contents');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'directory', path: 'src/lib' }), '/repos/acme/demo/contents/src/lib');
  assert.equal(githubPath({ owner: 'acme', repo: 'demo', kind: 'directory', path: 'src', ref: 'dev' }), '/repos/acme/demo/contents/src?ref=dev');
  for (const path of ['../secrets', '/etc', 'a//b', 'a/./b', 'a\\b']) {
    assert.throws(() => githubPath({ owner: 'acme', repo: 'demo', kind: 'directory', path }), PublicError, path);
  }
  assert.throws(() => githubPath({ owner: 'acme', repo: 'bad/repo', kind: 'directory' }), PublicError);
});

test('directory summaries expose entry metadata only', () => {
  const entries = Array.from({ length: 120 }, (_, index) => ({
    name: 'file' + index, path: 'dir/file' + index, type: 'file', size: index,
    sha: 'a'.repeat(40), content: 'SECRET',
  }));
  const summary = summarize('directory', entries);
  assert.equal(summary.length, 100, 'Directory listings are bounded');
  assert.deepEqual(Object.keys(summary[0]), ['name', 'path', 'type', 'size', 'sha'], 'No file contents are returned');
  assert.ok(!JSON.stringify(summary).includes('SECRET'));
  assert.throws(() => summarize('directory', { name: 'single-file' }), PublicError);
});
