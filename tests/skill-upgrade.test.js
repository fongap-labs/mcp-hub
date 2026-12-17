import test from 'node:test';
import assert from 'node:assert/strict';
import { SkillRegistry } from '../src/core/skill-registry.ts';

const skill = (version, overrides = {}) => ({
  skillId: 'stats.describe', version, provider: 'fongap-labs', capabilityType: 'professional-compute',
  description: 'stats', dataClassification: 'L2', availabilityClass: 'A1', executionLocations: ['cloudflare'],
  ...overrides,
});

test('a pinned version wins over a newer one', () => {
  const registry = new SkillRegistry();
  registry.register(skill('1.0.0'));
  registry.register(skill('2.0.0'));
  assert.equal(registry.resolve('stats.describe').version, '2.0.0');
  registry.pin('stats.describe', '1.0.0');
  assert.equal(registry.resolve('stats.describe').version, '1.0.0');
  assert.equal(registry.pinnedVersion('stats.describe'), '1.0.0');
  assert.equal(registry.unpin('stats.describe'), true);
  assert.equal(registry.resolve('stats.describe').version, '2.0.0');
});

test('upgrades require review before they move the pin', () => {
  const registry = new SkillRegistry();
  registry.register(skill('1.0.0'));
  registry.register(skill('2.0.0'));
  registry.pin('stats.describe', '1.0.0');
  const proposal = registry.proposeUpgrade('stats.describe', '2.0.0');
  assert.deepEqual(proposal, { skillId: 'stats.describe', version: '2.0.0', current: '1.0.0' });
  assert.equal(registry.resolve('stats.describe').version, '1.0.0', 'A proposal changes nothing');
  assert.equal(registry.rejectUpgrade('stats.describe'), true);
  assert.equal(registry.resolve('stats.describe').version, '1.0.0');
  registry.proposeUpgrade('stats.describe', '2.0.0');
  assert.equal(registry.approveUpgrade('stats.describe').version, '2.0.0');
  assert.equal(registry.resolve('stats.describe').version, '2.0.0');
  assert.throws(() => registry.approveUpgrade('stats.describe'), /no_pending_upgrade/);
});

test('retiring a pinned version leaves it unresolvable until unpinned', () => {
  const registry = new SkillRegistry();
  registry.register(skill('1.0.0'));
  registry.register(skill('2.0.0'));
  registry.pin('stats.describe', '2.0.0');
  registry.retire('stats.describe', '2.0.0');
  assert.equal(registry.resolve('stats.describe'), undefined, 'No silent downgrade');
  registry.unpin('stats.describe');
  assert.equal(registry.resolve('stats.describe').version, '1.0.0');
});

test('invalid pins and proposals are rejected', () => {
  const registry = new SkillRegistry();
  registry.register(skill('1.0.0'));
  assert.throws(() => registry.pin('stats.describe', '9.9.9'), /unknown_skill_version/);
  registry.disable('stats.describe', '1.0.0');
  assert.throws(() => registry.pin('stats.describe', '1.0.0'), /skill_not_enabled/);
  assert.throws(() => registry.proposeUpgrade('stats.describe', '1.0.0'), /unknown_skill_version/);
});
