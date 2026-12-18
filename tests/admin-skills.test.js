import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './helpers/database.js';
import {
  grantEntitlement, loadEntitlementEngine, loadSkillRegistry, pinSkill, proposeUpgrade,
  readEntitlements, readSkillCatalog, registerSkill, resolveUpgrade, revokeEntitlement,
  transitionSkill, unpinSkill,
} from '../src/control/skill-entitlements.ts';
import { skillsPage, skillsAction } from '../src/admin-skills.ts';

const environment = () => ({ MCP_DB: openDatabase().db });

const registration = (overrides = {}) => ({
  skillId: 'stats.describe', version: '1.0.0', provider: 'fongap-labs', capabilityType: 'statistics',
  description: 'Descriptive statistics over synthetic data', dataClassification: 'L1',
  availabilityClass: 'A1', executionLocations: ['cloudflare'], ...overrides,
});

test('skill versions persist, list and rehydrate', async () => {
  const env = environment();
  await registerSkill(env, registration());
  await registerSkill(env, registration({ version: '2.0.0' }));
  const catalog = await readSkillCatalog(env);
  assert.deepEqual(catalog.map(skill => skill.version), ['2.0.0', '1.0.0']);
  assert.ok(catalog.every(skill => skill.state === 'enabled' && skill.pinVersion === null));
  assert.equal((await loadSkillRegistry(env)).list().length, 2);
  await assert.rejects(registerSkill(env, registration()), /duplicate_skill_version/);
  await assert.rejects(registerSkill(env, registration({ version: '3.0.0', dataClassification: 'L9' })), /invalid_data_classification/);
  await assert.rejects(registerSkill(env, registration({ version: '3.0.0', executionLocations: [] })), /invalid_execution_locations/);
});

test('state transitions and pins follow the domain rules', async () => {
  const env = environment();
  await registerSkill(env, registration());
  await registerSkill(env, registration({ version: '2.0.0' }));
  await transitionSkill(env, { skillId: 'stats.describe', version: '2.0.0', action: 'disable' });
  let catalog = await readSkillCatalog(env);
  assert.equal(catalog.find(skill => skill.version === '2.0.0').state, 'disabled');
  assert.equal((await loadSkillRegistry(env)).resolve('stats.describe').version, '1.0.0', 'A disabled version is not resolved');
  await transitionSkill(env, { skillId: 'stats.describe', version: '2.0.0', action: 'enable' });
  await pinSkill(env, { skillId: 'stats.describe', version: '1.0.0' });
  assert.equal((await loadSkillRegistry(env)).resolve('stats.describe').version, '1.0.0', 'A pin wins over a newer version');
  assert.equal(await unpinSkill(env, 'stats.describe'), true);
  assert.equal(await unpinSkill(env, 'stats.describe'), false);
  await transitionSkill(env, { skillId: 'stats.describe', version: '2.0.0', action: 'retire' });
  await assert.rejects(transitionSkill(env, { skillId: 'stats.describe', version: '2.0.0', action: 'enable' }), /invalid_skill_transition/);
  await assert.rejects(transitionSkill(env, { skillId: 'stats.describe', version: '9.9.9', action: 'disable' }), /unknown_skill_version/);
  await assert.rejects(pinSkill(env, { skillId: 'stats.describe', version: '2.0.0' }), /skill_not_enabled/);
  catalog = await readSkillCatalog(env);
  assert.equal(catalog.find(skill => skill.version === '2.0.0').state, 'retired');
});

test('upgrade proposals require review before they move the pin', async () => {
  const env = environment();
  await registerSkill(env, registration());
  await registerSkill(env, registration({ version: '1.1.0' }));
  await pinSkill(env, { skillId: 'stats.describe', version: '1.0.0' });
  await proposeUpgrade(env, { skillId: 'stats.describe', version: '1.1.0' });
  assert.equal((await readSkillCatalog(env)).find(skill => skill.version === '1.1.0').pendingUpgrade, '1.1.0');
  await resolveUpgrade(env, { skillId: 'stats.describe', approve: true });
  assert.equal((await loadSkillRegistry(env)).pinnedVersion('stats.describe'), '1.1.0');
  assert.equal((await readSkillCatalog(env)).find(skill => skill.version === '1.1.0').pendingUpgrade, null);
  await assert.rejects(resolveUpgrade(env, { skillId: 'stats.describe', approve: true }), /no_pending_upgrade/);
  await proposeUpgrade(env, { skillId: 'stats.describe', version: '1.0.0' });
  await resolveUpgrade(env, { skillId: 'stats.describe', approve: false });
  assert.equal((await loadSkillRegistry(env)).pinnedVersion('stats.describe'), '1.1.0', 'A rejected proposal changes nothing');
});

test('entitlements persist, revoke and reject invalid grants', async () => {
  const env = environment();
  await registerSkill(env, registration());
  const grant = await grantEntitlement(env, { principalId: 'org-a', skillId: 'stats.describe', version: '1.0.0', quota: 5 });
  assert.match(grant.entitlementId, /^ent_/);
  const grants = await readEntitlements(env);
  assert.equal(grants.length, 1);
  assert.equal(grants[0].quota, 5);
  assert.equal((await loadEntitlementEngine(env)).check('org-a', 'stats.describe', { version: '1.0.0' }).allowed, true);
  assert.equal(await revokeEntitlement(env, grant.entitlementId), true);
  assert.equal((await readEntitlements(env))[0].state, 'revoked');
  assert.equal(await revokeEntitlement(env, grant.entitlementId), false);
  assert.equal(await revokeEntitlement(env, 'ent_missing'), false);
  await assert.rejects(grantEntitlement(env, { principalId: 'org-a', skillId: 'missing.skill', quota: 5 }), /unknown_skill/);
  await assert.rejects(grantEntitlement(env, { principalId: '', skillId: 'stats.describe', quota: 5 }), /invalid_principal/);
  await assert.rejects(grantEntitlement(env, { principalId: 'org-a', skillId: 'stats.describe', quota: 0 }), /invalid_quota/);
});

test('corrupt persisted counters fail closed on hydration', async () => {
  const env = environment();
  await env.MCP_DB.prepare('INSERT INTO entitlements(entitlement_id,principal_id,skill_id,version,quota,consumed,reserved,expires_at,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind('ent_bad', 'org-a', 'stats.describe', null, 1, 2, 0, null, 'active', Date.now()).run();
  await assert.rejects(loadEntitlementEngine(env), /invalid_counters/);
});

test('the skills page and actions require an admin session', async () => {
  const env = { MCP_PUBLIC_URL: 'https://mcp.example', MCP_DB: openDatabase().db };
  const page = await skillsPage(new Request('https://mcp.example/admin/skills'), env);
  assert.equal(page.status, 401);
  const notGet = await skillsPage(new Request('https://mcp.example/admin/skills', { method: 'POST' }), env);
  assert.equal(notGet.status, 405);
  const action = await skillsAction(new Request('https://mcp.example/admin/skills/register', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ skillId: 'x', version: '1', provider: 'p', capabilityType: 'c', description: 'd', dataClassification: 'L1', availabilityClass: 'A1', executionLocations: 'cloudflare' }).toString(),
  }), env, '/admin/skills/register');
  assert.equal(action.status, 401);
  assert.equal((await env.MCP_DB.prepare('SELECT COUNT(*) AS n FROM skills').first()).n, 0, 'Nothing is written without a session');
});
