import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderClientRow } from '../src/admin-render.ts';
import { escapeHtml } from '../src/util.ts';

const copy = JSON.parse(readFileSync(new URL('../src/i18n/zh-CN.json', import.meta.url), 'utf8'));
const client = {
  client_id: 'client-1', client_name: 'Delta', redirect_uris: '["http://127.0.0.1/cb"]',
  approved: 1, allowed_owners: '["acme"]', allow_write: 0, allowed_resources: '[]', allowed_tools: '[]',
};

test('the client row shows live account counts and the replay warning', () => {
  const html = renderClientRow(copy, client, escapeHtml, [], {
    activeAccessTokens: 2, activeRefreshTokens: 1, activeGrants: 1, nextExpiry: 1767225600, replayRisk: true,
  });
  assert.ok(html.includes('访问令牌 2'));
  assert.ok(html.includes('刷新令牌 1'));
  assert.ok(html.includes('重放风险'));
  assert.ok(html.includes('2026-01-01'));
  const clean = renderClientRow(copy, client, escapeHtml, [], {
    activeAccessTokens: 0, activeRefreshTokens: 0, activeGrants: 0, nextExpiry: null, replayRisk: false,
  });
  assert.ok(clean.includes('最近到期 无'));
  assert.ok(!clean.includes('重放风险'));
  const withoutAccount = renderClientRow(copy, client, escapeHtml, []);
  assert.ok(!withoutAccount.includes('活动账户'), 'No account block when no summary is supplied');
});
