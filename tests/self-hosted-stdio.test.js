import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveStdio } from '../runtime/self-hosted/stdio.ts';
import { localEnvironment } from '../runtime/self-hosted/entry.ts';
import { createLocalQueue } from '../runtime/self-hosted/queue.ts';

async function* lines(...messages) {
  for (const message of messages) yield Buffer.from(message + '\n');
}

test('stdio serves the shared core line by line', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'self-stdio-'));
  try {
    const env = await localEnvironment('http://127.0.0.1:8787', join(dir, 'hub.db'), undefined, createLocalQueue());
    const output = [];
    await serveStdio({
      env,
      input: lines(
        '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
        'not json',
        '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      ),
      output: { write: chunk => output.push(chunk) },
    });
    assert.equal(output.length, 3, 'Every unauthenticated line is answered, including notifications');
    for (const line of output) {
      const body = JSON.parse(line);
      assert.equal(body.error, 'Authentication required', 'Auth precedes parsing and dispatch');
    }
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort */ }
  }
});

test('oversized stdio lines are rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'self-stdio-'));
  try {
    const env = await localEnvironment('http://127.0.0.1:8787', join(dir, 'hub.db'), undefined, createLocalQueue());
    await assert.rejects(serveStdio({
      env, maxLineBytes: 1024,
      input: lines('x'.repeat(2048)),
      output: { write: () => {} },
    }), /stdio_line_too_large/);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort */ }
  }
});
