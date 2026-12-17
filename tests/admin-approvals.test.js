import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalRowState, approvalsPage } from '../src/admin-approvals.ts';

const row = (overrides = {}) => ({
  id: 'a'.repeat(43), clientId: 'client-1', owner: 'acme', repo: 'demo', title: 't', status: 'pending', expiresAt: 2000, ...overrides,
});

test('the row state reflects expiry and binding validity', () => {
  assert.equal(approvalRowState(row(), { valid: true }, 1000), 'pending');
  assert.equal(approvalRowState(row(), { valid: true }, 2000), 'expired');
  assert.equal(approvalRowState(row(), { valid: false, reason: 'arguments_changed' }, 1000), 'invalid:arguments_changed');
  assert.equal(approvalRowState(row({ status: 'approved' }), { valid: false, reason: 'auth_changed' }, 3000), 'approved',
    'Settled rows keep their settled state');
});

test('the approvals page requires an admin session', async () => {
  const env = { MCP_PUBLIC_URL: 'https://mcp.example' };
  const unauthorized = await approvalsPage(new Request('https://mcp.example/admin/approvals'), env);
  assert.equal(unauthorized.status, 401);
  const notGet = await approvalsPage(new Request('https://mcp.example/admin/approvals', { method: 'POST' }), env);
  assert.equal(notGet.status, 405);
});
