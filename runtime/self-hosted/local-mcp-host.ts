import { spawn } from 'node:child_process';

/**
 * Local MCP host: owns one stdio MCP server child process and exposes a
 * bounded JSON-RPC request interface. Lines are length-limited, requests time
 * out, and child stderr text is never surfaced (it may contain private data).
 */

export interface LocalMcpHostOptions {
  command: readonly string[];
  env?: Record<string, string>;
  cwd?: string;
  maxLineBytes?: number;
  requestTimeoutMs?: number;
  onNotification?: (message: unknown) => void;
}

export interface LocalMcpHost {
  readonly pid: number | undefined;
  request(method: string, params?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export class LocalMcpHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalMcpHostError';
  }
}

const METHOD = /^[A-Za-z][A-Za-z0-9/._-]{0,127}$/;

export function createLocalMcpHost({
  command, env, cwd, maxLineBytes = 1048576, requestTimeoutMs = 30000, onNotification,
}: LocalMcpHostOptions): LocalMcpHost {
  if (!Array.isArray(command) || command.length === 0 || !command.every(part => typeof part === 'string' && part)) {
    throw new TypeError('invalid_host_command');
  }
  if (!Number.isSafeInteger(maxLineBytes) || maxLineBytes < 1024 || maxLineBytes > 8 * 1024 * 1024) {
    throw new TypeError('invalid_max_line_bytes');
  }
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > 600000) {
    throw new TypeError('invalid_request_timeout');
  }
  const child = spawn(command[0]!, command.slice(1), {
    cwd,
    env: env === undefined ? process.env : { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let sequence = 0;
  let buffer = '';
  let closed = false;
  const pending = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  const failAll = (message: string): void => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new LocalMcpHostError(message));
    }
    pending.clear();
  };

  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      if (line.length > maxLineBytes) { failAll('host_line_too_large'); continue; }
      let message: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        message = parsed as Record<string, unknown>;
      } catch { failAll('host_invalid_json'); continue; }
      const id = message.id;
      if (typeof id === 'number' && pending.has(id)) {
        const entry = pending.get(id)!;
        pending.delete(id);
        clearTimeout(entry.timer);
        if (message.error !== undefined) entry.reject(new LocalMcpHostError('host_error'));
        else entry.resolve(message.result);
      } else if (typeof message.method === 'string') {
        onNotification?.(message);
      }
    }
    if (buffer.length > maxLineBytes) { buffer = ''; failAll('host_line_too_large'); }
  });
  child.stderr.on('data', () => { /* never surface child stderr text */ });
  child.on('exit', () => { closed = true; failAll('host_exited'); });
  child.on('error', () => { closed = true; failAll('host_unavailable'); });

  return {
    get pid(): number | undefined { return child.pid; },
    request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
      if (typeof method !== 'string' || !METHOD.test(method)) return Promise.reject(new TypeError('invalid_method'));
      if (!params || typeof params !== 'object' || Array.isArray(params)) return Promise.reject(new TypeError('invalid_params'));
      if (closed) return Promise.reject(new LocalMcpHostError('host_closed'));
      sequence += 1;
      const id = sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new LocalMcpHostError('host_timeout'));
        }, requestTimeoutMs);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      failAll('host_closed');
      child.stdin.end();
      child.kill();
      await new Promise<void>(resolve => child.once('exit', () => resolve()));
    },
  };
}
