import test from 'node:test';
import assert from 'node:assert/strict';
import { createIsolatedNetwork, isolatedEnvironment } from '../runtime/self-hosted/isolated.ts';

test('isolated network only reaches explicitly allowed hosts', async () => {
  const requests = [];
  const network = createIsolatedNetwork({
    allowedHosts: ['api.example.com'],
    fetchImpl: async url => { requests.push(String(url)); return new Response('ok'); },
  });
  assert.equal(await (await network.fetch('https://api.example.com/data')).text(), 'ok');
  await assert.rejects(network.fetch('https://other.example.com/'), /isolated_network_blocked/);
  await assert.rejects(network.fetch('http://api.example.com/'), /isolated_network_blocked/,
    'Plain HTTP is never allowed for public hosts');
  await assert.rejects(network.fetch('http://127.0.0.1:8080/'), /isolated_network_blocked/,
    'Loopback requires explicit opt-in');
  assert.equal(requests.length, 1);
  assert.deepEqual(isolatedEnvironment(), { MCP_ISOLATED_MODE: 'enabled' });
});

test('loopback can be enabled for local MCP servers without opening the internet', async () => {
  const network = createIsolatedNetwork({ allowLoopback: true, fetchImpl: async () => new Response('local') });
  assert.equal(await (await network.fetch('http://127.0.0.1:7777/mcp')).text(), 'local');
  await assert.rejects(network.fetch('https://api.example.com/'), /isolated_network_blocked/);
  await assert.rejects(network.fetch('http://user:pass@127.0.0.1/'), /isolated_network_blocked/);
});
