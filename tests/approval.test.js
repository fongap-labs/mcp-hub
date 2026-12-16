import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  GITHUB_CREATE_ISSUE_TOOL, approvalArgumentsDigest, approvalDigest, canonicalApproval,
} from '../src/approval.ts';

const sha = value => createHash('sha256').update(value).digest('base64url');

test('the legacy GitHub approval digest is byte-stable', async () => {
  const digest = await approvalArgumentsDigest({ owner: 'Acme', repo: 'demo', title: 't', body: 'b' });
  assert.equal(digest, sha('{"toolId":"github:github_create_issue","owner":"acme","repo":"demo","title":"t","body":"b"}'),
    'Stored approvals must remain verifiable: the canonical form cannot change silently');
  assert.equal(digest, await approvalArgumentsDigest({ owner: 'acme', repo: 'demo', title: 't', body: 'b' }));
  assert.equal(GITHUB_CREATE_ISSUE_TOOL, 'github:github_create_issue');
});

test('generic approval bindings are canonical and order-independent', async () => {
  const a = await approvalDigest({ toolId: 'stats:stats_describe', arguments: { values: [1, 2], precision: 4 } });
  const b = await approvalDigest({ toolId: 'stats:stats_describe', arguments: { precision: 4, values: [1, 2] } });
  assert.equal(a, b);
  assert.notEqual(a, await approvalDigest({ toolId: 'stats:stats_describe', arguments: { values: [1, 3], precision: 4 } }),
    'Changed arguments invalidate the approval');
  assert.notEqual(a, await approvalDigest({ toolId: 'other:tool', arguments: { values: [1, 2], precision: 4 } }),
    'Changed tool invalidates the approval');
  assert.match(canonicalApproval({ toolId: 't', arguments: { b: 2, a: 1 } }), /"v":2/);
});

test('invalid bindings fail closed', async () => {
  await assert.rejects(approvalDigest({ toolId: '', arguments: {} }), /invalid_approval_binding/);
  await assert.rejects(approvalDigest({ toolId: 't', arguments: [] }), /invalid_approval_binding/);
});
