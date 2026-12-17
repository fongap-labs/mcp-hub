import type { Env } from '../../src/types.ts';
import { createWorkerApp } from '../../src/app.ts';

/**
 * Serves the shared core over stdio: one JSON-RPC message per line on stdin,
 * one response per line on stdout. Notifications (no id) produce no output.
 * The line length is bounded so a hostile stream cannot exhaust memory.
 */

export interface StdioOptions {
  env: Env;
  input?: AsyncIterable<Buffer | string>;
  output?: { write: (chunk: string) => unknown };
  maxLineBytes?: number;
}

export async function serveStdio({
  env, input = process.stdin, output = process.stdout, maxLineBytes = 1048576,
}: StdioOptions): Promise<void> {
  if (!env || typeof env.MCP_PUBLIC_URL !== 'string') throw new TypeError('local_env_required');
  if (!Number.isSafeInteger(maxLineBytes) || maxLineBytes < 1024 || maxLineBytes > 8 * 1024 * 1024) {
    throw new TypeError('invalid_max_line_bytes');
  }
  const app = createWorkerApp();
  let buffer = '';
  for await (const chunk of input) {
    buffer += chunk.toString();
    if (buffer.length > maxLineBytes && !buffer.includes('\n')) throw new Error('stdio_line_too_large');
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      if (line.length > maxLineBytes) throw new Error('stdio_line_too_large');
      const request = new Request(env.MCP_PUBLIC_URL + '/', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: line,
      });
      const response = await app.fetch(request, env);
      if (response.status === 202 || response.body === null) continue;
      const text = await response.text();
      output.write(text + '\n');
    }
  }
}
