import test from 'node:test';
import assert from 'node:assert/strict';
import { collectEvidence, redactConfig, serializeEvidence } from '../runtime/self-hosted/evidence-export.ts';

const env = {
  PATH: '/usr/bin', MCP_PUBLIC_URL: 'http://127.0.0.1:8787',
  MCP_RUNTIME_KEY: 'runtime-secret-value', GITHUB_TOKEN: 'ghp_secret',
  MCP_ACTIVE_ID: 'v1', UNSET_VALUE: undefined,
};

test('configuration is redacted by key and sorted', () => {
  const config = redactConfig(env);
  assert.equal(config.MCP_RUNTIME_KEY, '[REDACTED]');
  assert.equal(config.GITHUB_TOKEN, '[REDACTED]');
  assert.equal(config.PATH, '/usr/bin');
  assert.equal(config.UNSET_VALUE, undefined);
  assert.deepEqual(Object.keys(config), Object.keys(config).sort());
});

test('the evidence bundle is complete, stable and secret-free', () => {
  const bundle = collectEvidence({
    version: '0.1.0', build: 'a729726', environment: 'node-v26.13.0 win32-x64', env,
    changes: [{ commit: 'a729726', subject: 'merge' }],
    tests: [{ name: 'benchmark-core', status: 'Passed' }],
    now: 1234,
  });
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.generatedAt, 1234);
  assert.equal(bundle.build, 'a729726');
  const serialized = serializeEvidence(bundle);
  assert.ok(!serialized.includes('runtime-secret-value'));
  assert.ok(!serialized.includes('ghp_secret'));
  assert.ok(serialized.includes('"MCP_RUNTIME_KEY": "[REDACTED]"'));
  assert.ok(serialized.endsWith('\n'));
});

test('invalid evidence is rejected', () => {
  const base = { version: '0.1.0', environment: 'e', env: {} };
  assert.throws(() => collectEvidence({ ...base, version: 'latest' }), /invalid_version/);
  assert.throws(() => collectEvidence({ ...base, environment: '' }), /invalid_environment/);
  assert.throws(() => collectEvidence({ ...base, changes: [{ commit: 'xyz', subject: 's' }] }), /invalid_change/);
  assert.throws(() => collectEvidence({ ...base, tests: [{ name: '', status: 'x' }] }), /invalid_test/);
});
