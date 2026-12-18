import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import worker from '../src/index.ts';
import { getSession } from '../src/admin.ts';
import { b64 } from '../src/util.ts';
import { totpAt } from '../src/totp.ts';
import { accessFixture, accessIssuer, accessAud } from './helpers/access.ts';
import { openDatabase } from './helpers/database.js';
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const origin = 'https://mcp.example';
const { db, sqlite } = openDatabase();
let accessAssertion = '';
const req = (path, method = 'GET', body = null, headers = {}) => new Request(origin + path, {
  method,
  headers: {
    ...headers,
    ...(path.startsWith('/admin') ? { 'Cf-Access-Jwt-Assertion': accessAssertion } : {}),
  },
  body,
});

test('admin pages are Access-protected, session-gated and CSRF-checked', async () => {
  const auth = await accessFixture();
  accessAssertion = auth.assertion;
  const originalFetch = globalThis.fetch;
  // The Access JWKS is the only allowed network origin in this test.
  globalThis.fetch = async url => {
    if (new URL(url).origin === accessIssuer) return Response.json(auth.jwks);
    throw new Error('unexpected network call: ' + url);
  };
  try {
  const env = {
    MCP_DB: db, MCP_PUBLIC_URL: origin, MCP_ACCESS_ISSUER: accessIssuer, MCP_ACCESS_AUD: accessAud,
    MCP_TOTP_SECRET: ('JBSWY3DP').repeat(4), MCP_COOKIE_KEY: 'c'.repeat(48),
    MCP_KEYRING_JSON: JSON.stringify({ v1: b64(crypto.getRandomValues(new Uint8Array(32))) }), MCP_ACTIVE_ID: 'v1',
  };

  const page = await worker.fetch(req('/admin'), env);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src/);
  assert.match(await page.text(), /totp_code/);

  const step = Math.floor(Date.now() / 30000);
  const login = await worker.fetch(req('/admin/login', 'POST',
    new URLSearchParams({ totp_code: await totpAt(env.MCP_TOTP_SECRET, step - 1) }).toString(),
    { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin }), env);
  assert.equal(login.status, 303);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const session = await getSession(req('/admin', 'GET', null, { Cookie: cookie }), env);
  assert.ok(session?.csrf, 'A signed session with a CSRF nonce is issued');

  // A real policy mutation: approve a client, then revoke it.
  sqlite.prepare('INSERT INTO oauth_clients(client_id,client_name,redirect_uris,approved,allowed_owners,allow_write,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('client-e2e', 'E2E Client', '["http://127.0.0.1:1234/cb"]', 0, '[]', 0, Date.now());
  const mutation = body => worker.fetch(req('/admin/api/client-approval', 'POST', JSON.stringify(body), {
    'Content-Type': 'application/json', Origin: origin, Cookie: cookie, 'X-CSRF-Token': session.csrf,
  }), env);
  const approval = await mutation({
    clientId: 'client-e2e', approved: true, allowedOwners: [],
    allowedResources: ['synthetic'], allowedTools: ['synthetic:synthetic_rule_evaluate'], allowWrite: false,
  });
  assert.equal(approval.status, 200, await approval.clone().text());
  const approved = sqlite.prepare('SELECT approved,allowed_resources,allowed_tools,auth_version FROM oauth_clients WHERE client_id=?').get('client-e2e');
  assert.equal(approved.approved, 1);
  assert.ok(String(approved.allowed_tools).includes('synthetic_rule_evaluate'));
  assert.ok(String(approved.allowed_resources).includes('synthetic'));
  const revoke = await mutation({ clientId: 'client-e2e', approved: false });
  assert.equal(revoke.status, 200);
  const revoked = sqlite.prepare('SELECT approved,allowed_tools,auth_version FROM oauth_clients WHERE client_id=?').get('client-e2e');
  assert.equal(revoked.approved, 0);
  assert.equal(revoked.allowed_tools, '[]');
  assert.ok(revoked.auth_version > approved.auth_version, 'Every policy change bumps the auth version');

  const css = await worker.fetch(req('/admin/app.css'), env);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);

  assert.equal((await (await worker.fetch(new Request(origin + '/health'), env)).json()).isolated, false);
  assert.equal((await (await worker.fetch(new Request(origin + '/health'), { ...env, MCP_ISOLATED_MODE: 'enabled' })).json()).isolated, true,
    'Isolated mode is reported by health, not inferred');

  const servicePage = await worker.fetch(req('/admin/synthetic', 'GET', null, { Cookie: cookie }), env);
  assert.equal(servicePage.status, 200);
  const serviceHtml = await servicePage.text();
  assert.ok(serviceHtml.includes('synthetic:synthetic_rule_evaluate'), 'The service page lists the tool policy id');
  assert.ok(serviceHtml.includes('synthetic_skill_info'), 'Every declared tool is listed');

  const diagnostics = await worker.fetch(req('/admin/diagnostics', 'GET', null, { Cookie: cookie }), env);
  assert.equal(diagnostics.status, 200);
  const diagnosticsHtml = await diagnostics.text();
  assert.ok(diagnosticsHtml.includes('synthetic'), 'Registered modules are reported');
  assert.ok(diagnosticsHtml.includes('database'));
  assert.ok(!diagnosticsHtml.includes(env.MCP_TOTP_SECRET), 'Diagnostics never leak secrets');
  assert.ok(!diagnosticsHtml.includes(env.MCP_COOKIE_KEY));
  assert.ok(!diagnosticsHtml.includes(env.MCP_KEYRING_JSON));
  const anonymousDiagnostics = await worker.fetch(req('/admin/diagnostics'), env);
  assert.equal(anonymousDiagnostics.status, 401, 'Diagnostics require an admin session');

  const runners = await worker.fetch(req('/admin/runners', 'GET', null, { Cookie: cookie }), env);
  assert.equal(runners.status, 200);
  const runnersHtml = await runners.text();
  assert.ok(runnersHtml.includes('Runner 与执行资源'));
  const anonymousRunners = await worker.fetch(req('/admin/runners'), env);
  assert.equal(anonymousRunners.status, 401, 'Runner resources require an admin session');

  // Skill catalog and entitlement management: real session, CSRF, D1 writes.
  const skillsPageResponse = await worker.fetch(req('/admin/skills', 'GET', null, { Cookie: cookie }), env);
  assert.equal(skillsPageResponse.status, 200);
  assert.match(await skillsPageResponse.text(), /Skill 目录/);
  const skillsForm = (path, fields) => worker.fetch(req(path, 'POST', new URLSearchParams(fields).toString(), {
    'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, Cookie: cookie,
  }), env);
  const registered = await skillsForm('/admin/skills/register', {
    csrf: session.csrf, skillId: 'stats.describe', version: '1.0.0', provider: 'fongap-labs',
    capabilityType: 'statistics', description: 'Synthetic statistics', dataClassification: 'L1',
    availabilityClass: 'A1', executionLocations: 'cloudflare',
  });
  assert.equal(registered.status, 303, await registered.clone().text());
  assert.equal(sqlite.prepare('SELECT state FROM skills WHERE skill_id=? AND version=?').get('stats.describe', '1.0.0').state, 'enabled');
  const granted = await skillsForm('/admin/skills/entitlements', {
    csrf: session.csrf, principalId: 'org-synthetic', skillId: 'stats.describe', quota: '2',
  });
  assert.equal(granted.status, 303);
  const grantRow = sqlite.prepare('SELECT quota,state FROM entitlements WHERE principal_id=?').get('org-synthetic');
  assert.equal(grantRow.quota, 2);
  assert.equal(grantRow.state, 'active');
  const disabled = await skillsForm('/admin/skills/transition', { csrf: session.csrf, skillId: 'stats.describe', version: '1.0.0', action: 'disable' });
  assert.equal(disabled.status, 303);
  assert.equal(sqlite.prepare('SELECT state FROM skills WHERE skill_id=? AND version=?').get('stats.describe', '1.0.0').state, 'disabled');
  const noSkillsCsrf = await skillsForm('/admin/skills/register', { skillId: 'other.skill', version: '1.0.0', provider: 'p', capabilityType: 'c', description: 'd', dataClassification: 'L1', availabilityClass: 'A1', executionLocations: 'cloudflare' });
  assert.equal(noSkillsCsrf.status, 403, 'Skill mutations require the CSRF nonce');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM skills WHERE skill_id=?').get('other.skill').n, 0);

  const withoutCsrf = await worker.fetch(req('/admin/api/client-approval', 'POST',
    JSON.stringify({ clientId: 'client-x', approved: false }),
    { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }), env);
  assert.equal(withoutCsrf.status, 403, 'CSRF is mandatory for admin mutations');

  const crossOrigin = await worker.fetch(req('/admin/api/client-approval', 'POST',
    JSON.stringify({ clientId: 'client-x', approved: false }),
    { 'Content-Type': 'application/json', Origin: 'https://evil.example', Cookie: cookie, 'X-CSRF-Token': session.csrf }), env);
  assert.equal(crossOrigin.status, 403, 'Cross-origin mutations are rejected');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
