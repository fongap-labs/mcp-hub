import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_SERVERS, moduleForAdminPath, registerMcpModules, serverForMetadata, serverForPath, toolPolicyId,
} from '../src/gateway/registry.ts';

function endpoint(overrides = {}) {
  return {
    id: 'e1', path: '/x', resourcePath: '/x',
    metadataPath: '/.well-known/oauth-protected-resource/x', name: 'x', title: 'X',
    ...overrides,
  };
}

function moduleOf(overrides = {}) {
  return {
    id: 'm1', description: 'd', instructions: 'i', endpoints: [endpoint()],
    listTools: () => [], callTool: async () => ({}),
    ...overrides,
  };
}

test('the registry is the single source of tool identity', () => {
  const servers = registerMcpModules([moduleOf()]);
  assert.equal(servers.length, 1);
  assert.ok(Object.isFrozen(servers));
  assert.equal(toolPolicyId('github', 'github_get_repository'), 'github:github_get_repository');
  assert.notEqual(toolPolicyId('m', 'a:b'), toolPolicyId('m:a', 'b'), 'Encoding keeps module and tool boundaries unambiguous');
});

test('registration rejects duplicate or inconsistent declarations', () => {
  assert.throws(() => registerMcpModules([moduleOf(), moduleOf()]), /Duplicate or empty MCP module id/);
  assert.throws(() => registerMcpModules([
    moduleOf({ id: 'a' }), moduleOf({ id: 'b' }),
  ]), /Duplicate or empty MCP endpoint id/);
  assert.throws(() => registerMcpModules([
    moduleOf({ id: 'a', endpoints: [endpoint({ id: 'e1' })] }),
    moduleOf({ id: 'b', endpoints: [endpoint({ id: 'e2' })] }),
  ]), /Duplicate MCP endpoint path/);
  assert.throws(() => registerMcpModules([
    moduleOf({ endpoints: [endpoint({ resourcePath: '/wrong' })] }),
  ]), /OAuth Resource paths must match/);
  assert.throws(() => registerMcpModules([
    moduleOf({ endpoints: [endpoint({ metadataPath: '/.well-known/oauth-protected-resource/wrong' })] }),
  ]), /metadata path does not match/);
});

test('the deployed entries are the aggregate and standalone GitHub resources', () => {
  assert.deepEqual(MCP_SERVERS.map(server => server.path), ['/', '/github', '/stats', '/synthetic']);
  assert.deepEqual(MCP_SERVERS.map(server => server.resourcePath), ['', '/github', '/stats', '/synthetic']);
  assert.equal(MCP_SERVERS.filter(server => server.module.id === 'github').length, 2,
    'GitHub serves the aggregate and standalone entries from one module declaration');
  assert.equal(serverForPath('/github')?.module.id, 'github');
  assert.equal(serverForPath('/stats')?.module.id, 'stats');
  assert.equal(serverForPath('/synthetic')?.module.id, 'synthetic');
  assert.equal(serverForMetadata('/.well-known/oauth-protected-resource/github')?.path, '/github');
  assert.equal(moduleForAdminPath('/admin/github')?.id, 'github');
  assert.equal(moduleForAdminPath('/admin/unknown'), undefined);
});
