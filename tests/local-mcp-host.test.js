import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createLocalMcpHost } from '../runtime/self-hosted/local-mcp-host.ts';

const echoServer = fileURLToPath(new URL('./fixtures/stdio-echo-server.mjs', import.meta.url));

test('a stdio MCP host answers concurrent requests by id', async () => {
  const host = createLocalMcpHost({ command: ['node', echoServer] });
  try {
    const [first, second] = await Promise.all([
      host.request('tools/list', { a: 1 }),
      host.request('tools/call', { b: 2 }),
    ]);
    assert.deepEqual(first, { echo: { a: 1 } });
    assert.deepEqual(second, { echo: { b: 2 } });
    assert.ok(Number.isSafeInteger(host.pid));
  } finally {
    await host.close();
  }
});

test('timeouts and child exits reject pending requests', async () => {
  const silent = createLocalMcpHost({ command: ['node', '-e', 'process.stdin.resume()'], requestTimeoutMs: 50 });
  try {
    await assert.rejects(silent.request('tools/list'), /host_timeout/);
  } finally {
    await silent.close();
  }
  const exiting = createLocalMcpHost({ command: ['node', '-e', 'process.exit(0)'] });
  await assert.rejects(exiting.request('tools/list'), /host_exited|host_closed/);
  await exiting.close();
});

test('invalid child output and oversized lines fail closed', async () => {
  const badJson = createLocalMcpHost({ command: ['node', '-e', "process.stdin.once('data',()=>process.stdout.write('not json\\n'))"] });
  try {
    await assert.rejects(badJson.request('tools/list'), /host_invalid_json/);
  } finally {
    await badJson.close();
  }
  const oversized = createLocalMcpHost({
    command: ['node', '-e', "process.stdin.once('data',()=>process.stdout.write('x'.repeat(4096)+'\\n'))"],
    maxLineBytes: 1024,
  });
  try {
    await assert.rejects(oversized.request('tools/list'), /host_line_too_large/);
  } finally {
    await oversized.close();
  }
});

test('invalid host configuration is rejected', () => {
  assert.throws(() => createLocalMcpHost({ command: [] }), /invalid_host_command/);
  assert.throws(() => createLocalMcpHost({ command: ['node'], maxLineBytes: 1 }), /invalid_max_line_bytes/);
  assert.throws(() => createLocalMcpHost({ command: ['node'], requestTimeoutMs: 0 }), /invalid_request_timeout/);
});
