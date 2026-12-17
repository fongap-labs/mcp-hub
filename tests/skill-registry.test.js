import test from 'node:test';
import assert from 'node:assert/strict';
import { SkillRegistry, compareVersions } from '../src/core/skill-registry.ts';

const skill = (overrides = {}) => ({
  skillId: 'stats.describe', version: '1.0.0', provider: 'fongap-labs',
  capabilityType: 'professional-compute', description: 'Descriptive statistics',
  dataClassification: 'L2', availabilityClass: 'A1', executionLocations: ['cloudflare'],
  ...overrides,
});

test('versions compare numerically', () => {
  assert.ok(compareVersions('1.2.10', '1.2.9') > 0);
  assert.ok(compareVersions('2.0.0', '1.99.99') > 0);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('registration is versioned and duplicate-free', () => {
  const registry = new SkillRegistry({ now: () => 42 });
  const registered = registry.register(skill());
  assert.equal(registered.state, 'enabled');
  assert.equal(registered.registeredAt, 42);
  assert.ok(Object.isFrozen(registered));
  assert.throws(() => registry.register(skill()), /duplicate_skill_version/);
  registry.register(skill({ version: '1.1.0' }));
  assert.equal(registry.list().length, 2);
});

test('resolution returns the highest enabled version', () => {
  const registry = new SkillRegistry();
  registry.register(skill({ version: '1.0.0' }));
  registry.register(skill({ version: '1.10.0' }));
  registry.register(skill({ version: '1.2.0' }));
  assert.equal(registry.resolve('stats.describe').version, '1.10.0');
  assert.equal(registry.resolve('stats.describe', '1.2.0').version, '1.2.0');
  assert.equal(registry.resolve('stats.describe', '9.9.9'), undefined);
});

test('disabled and retired skills are not resolvable', () => {
  const registry = new SkillRegistry();
  registry.register(skill({ version: '1.0.0' }));
  registry.register(skill({ version: '2.0.0' }));
  registry.disable('stats.describe', '2.0.0');
  assert.equal(registry.resolve('stats.describe').version, '1.0.0', 'Disabled versions fall back to the next enabled version');
  registry.retire('stats.describe', '1.0.0');
  assert.equal(registry.resolve('stats.describe'), undefined);
  assert.throws(() => registry.enable('stats.describe', '1.0.0'), /invalid_skill_transition/, 'Retirement is final');
  assert.equal(registry.list({ state: 'retired' }).length, 1);
});

test('invalid declarations fail closed', () => {
  const registry = new SkillRegistry();
  assert.throws(() => registry.register(skill({ skillId: '' })), /invalid_skill_id/);
  assert.throws(() => registry.register(skill({ dataClassification: 'L9' })), /invalid_data_classification/);
  assert.throws(() => registry.register(skill({ availabilityClass: 'A9' })), /invalid_availability_class/);
  assert.throws(() => registry.register(skill({ executionLocations: [] })), /invalid_execution_locations/);
  assert.throws(() => registry.register(skill({ executionLocations: ['cloudflare', 'cloudflare'] })), /invalid_execution_locations/);
  assert.throws(() => registry.disable('missing', '1.0.0'), /unknown_skill_version/);
});
