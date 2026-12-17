import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseServeArgs } from '../runtime/self-hosted/bin.ts';

test('serve arguments are bounded and loopback by default', () => {
  assert.deepEqual(parseServeArgs([], {}), { port: 8787, databasePath: 'mcp-hub.db', host: '127.0.0.1', allowExternalBind: false });
  assert.deepEqual(parseServeArgs(['--port', '9000', '--database', '/tmp/hub.db'], {}),
    { port: 9000, databasePath: '/tmp/hub.db', host: '127.0.0.1', allowExternalBind: false });
  assert.equal(parseServeArgs(['--host', '0.0.0.0', '--allow-external-bind', '1'], {}).allowExternalBind, true);
  assert.equal(parseServeArgs([], { MCP_PORT: '8790', MCP_ALLOW_EXTERNAL_BIND: '1' }).allowExternalBind, true);
  assert.throws(() => parseServeArgs(['--port', '0'], {}), /invalid_port/);
  assert.throws(() => parseServeArgs(['--port'], {}), /invalid_arguments/);
});

test('the deployment contract publishes only a loopback port', () => {
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  assert.match(dockerfile, /FROM node:26/);
  assert.match(dockerfile, /runtime\/self-hosted\/bin\.ts/);
  assert.ok(!/MCP_KEYRING_JSON|MCP_RUNTIME_KEY|ghp_|sk-/.test(dockerfile), 'No secrets are baked into the image');
  const compose = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
  assert.match(compose, /127\.0\.0\.1:8787:8787/);
  assert.ok(!/0\.0\.0\.0:8787:8787/.test(compose));
  assert.match(compose, /mcp-hub-data:\/data/);
});
