import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  GITHUB_CREATE_ISSUE_TOOL, approvalArgumentsDigest, approvalDigest, canonicalApproval, verifyApprovalBinding,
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

test('a stored approval is valid only while every binding dimension matches', () => {
  const valid = {
    toolId: 'github:github_create_issue', argumentsDigest: 'digest', policyVersion: 1,
    clientAuthVersion: 3, currentAuthVersion: 3,
    clientAllowedOwners: ['acme'], clientAllowedTools: ['github:github_create_issue'], owner: 'acme',
  };
  assert.deepEqual(verifyApprovalBinding(valid, 'digest'), { valid: true });
  assert.deepEqual(verifyApprovalBinding({ ...valid, policyVersion: 0 }, 'digest'), { valid: false, reason: 'policy_changed' });
  assert.deepEqual(verifyApprovalBinding({ ...valid, currentAuthVersion: 4 }, 'digest'), { valid: false, reason: 'auth_changed' });
  assert.deepEqual(verifyApprovalBinding({ ...valid, owner: 'other' }, 'digest'), { valid: false, reason: 'owner_not_allowed' });
  assert.deepEqual(verifyApprovalBinding({ ...valid, clientAllowedTools: [] }, 'digest'), { valid: false, reason: 'tool_not_allowed' });
  assert.deepEqual(verifyApprovalBinding(valid, 'changed'), { valid: false, reason: 'arguments_changed' });
});
