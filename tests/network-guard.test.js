import test from 'node:test';
import assert from 'node:assert/strict';
import { UnsafeNetworkTargetError, assertSafeTarget } from '../src/core/network-guard.ts';

const rejects = (input, policy, reason) => assert.throws(
  () => assertSafeTarget(input, policy),
  error => error instanceof UnsafeNetworkTargetError && error.message.includes(reason),
  `${input} should be rejected`,
);

test('public HTTPS targets are allowed', () => {
  assert.equal(assertSafeTarget('https://api.github.com/repos/a/b').hostname, 'api.github.com');
});

test('insecure schemes and embedded credentials are rejected', () => {
  rejects('http://api.github.com', {}, 'insecure_scheme');
  assert.doesNotThrow(() => assertSafeTarget('http://api.github.com', { allowHttp: true }));
  const withCredentials = new URL('https://api.github.com/');
  withCredentials.username = 'user';
  withCredentials.password = 'pass';
  rejects(withCredentials.href, {}, 'credentials_in_url');
  rejects('not a url', {}, 'invalid_url');
});

test('local, private and metadata targets are rejected', () => {
  for (const target of [
    'https://localhost/', 'https://foo.localhost/', 'https://printer.local/',
    'https://127.0.0.1/', 'https://10.0.0.5/', 'https://172.20.1.1/', 'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/',
    'https://[::1]/', 'https://[fd00::1]/', 'https://[fe80::1]/',
    'https://2130706433/', 'https://0x7f.0.0.1/',
  ]) rejects(target, {}, 'unsafe_network_target');
});

test('the allowlist is exact and case-insensitive', () => {
  assert.doesNotThrow(() => assertSafeTarget('https://API.GitHub.com/', { allowedHosts: ['api.github.com'] }));
  rejects('https://example.com/', { allowedHosts: ['api.github.com'] }, 'host_not_allowed');
  rejects('https://api.github.com/', { allowedHosts: [] }, 'host_not_allowed');
  rejects('https://127.0.0.1/', { allowedHosts: ['127.0.0.1'] }, 'private_address');
});
