import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Artifacts, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';
import { collectWorkspaceFiles, createWorkspace, removeWorkspace, writeFixture } from './workspace.ts';
import { sanitizeEnvironment } from './cli.ts';

/**
 * Minimal Agent Client Protocol (ACP) adapter: JSON-RPC 2.0 over newline
 * delimited stdio. Capabilities come from the agent's `initialize` response,
 * never from its name. The client advertises no filesystem or terminal
 * capabilities, so agents must do the work themselves; permission requests
 * are denied by default.
 */

export interface AcpOptions {
  command: readonly string[];
  env?: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

interface RpcMessage { jsonrpc?: string; id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code?: number; message?: string } }

interface Pending { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> }

const CLIENT_CAPABILITIES = Object.freeze({ fs: { readTextFile: false, writeTextFile: false } });

class AcpConnection {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #pending = new Map<number | string, Pending>();
  readonly #timeoutMs: number;
  readonly #maxBytes: number;
  readonly #onUpdate: (update: unknown) => void;
  readonly exited: Promise<void>;
  #nextId = 1;
  #buffer = '';
  #totalBytes = 0;
  #closed = false;
  #failure: Error | null = null;

  constructor(file: string, args: readonly string[], options: { cwd: string; env: Record<string, string>; timeoutMs: number; maxBytes: number; onUpdate: (update: unknown) => void }) {
    this.#child = spawn(file, args, { cwd: options.cwd, env: options.env, windowsHide: true });
    this.exited = new Promise(resolve => { this.#child.once('exit', () => resolve()); });
    this.#timeoutMs = options.timeoutMs;
    this.#maxBytes = options.maxBytes;
    this.#onUpdate = options.onUpdate;
    this.#child.stdout.setEncoding('utf8');
    this.#child.stdout.on('data', (chunk: string) => this.#read(chunk));
    this.#child.stderr.on('data', () => { /* stderr is bounded by the process pipe; not part of the protocol */ });
    this.#child.on('error', () => this.#fail(new Error('acp_unavailable')));
    this.#child.on('close', () => this.#fail(new Error('acp_closed')));
  }

  #fail(error: Error): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#failure = error;
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.#pending.clear();
  }

  #read(chunk: string): void {
    this.#totalBytes += Buffer.byteLength(chunk);
    if (this.#totalBytes > this.#maxBytes) { this.#fail(new Error('acp_output_too_large')); this.close(); return; }
    this.#buffer += chunk;
    let newline = this.#buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line) this.#dispatch(line);
      newline = this.#buffer.indexOf('\n');
    }
  }

  #dispatch(line: string): void {
    let message: RpcMessage;
    try { message = JSON.parse(line) as RpcMessage; } catch { this.#fail(new Error('acp_invalid_json')); this.close(); return; }
    if (typeof message.method === 'string' && message.id !== undefined) {
      // Agent -> client request: deny anything that could grant authority.
      const result = message.method === 'session/request_permission'
        ? { outcome: { outcome: 'cancelled' } }
        : undefined;
      this.#write(result === undefined
        ? { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method_not_found' } }
        : { jsonrpc: '2.0', id: message.id, result });
      return;
    }
    if (typeof message.method === 'string') {
      if (message.method === 'session/update' && message.params && typeof message.params === 'object') {
        this.#onUpdate((message.params as { update?: unknown }).update);
      }
      return;
    }
    if (message.id === undefined) return;
    const pending = this.#pending.get(message.id);
    if (!pending) return;
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error('acp_error:' + (message.error.message ?? 'unknown').slice(0, 200)));
    else pending.resolve(message.result);
  }

  #write(message: RpcMessage): void {
    if (this.#closed) return;
    this.#child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.#closed) return Promise.reject(this.#failure ?? new Error('acp_closed'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('acp_timeout'));
        this.close();
      }, this.#timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void { this.#write({ jsonrpc: '2.0', method, params }); }

  close(): void {
    this.#fail(new Error('acp_closed'));
    this.#child.stdin.end();
    this.#child.kill();
  }
}

export function createAcpAdapter({ command, env = {}, timeoutMs = 120000, maxOutputBytes = 262144 }: AcpOptions): BenchmarkAdapter {
  if (!Array.isArray(command) || command.length === 0 || !command.every(part => typeof part === 'string' && part)) {
    throw new TypeError('invalid_acp_command');
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1024 || maxOutputBytes > 4 * 1024 * 1024) {
    throw new TypeError('invalid_max_output');
  }
  let workspace = '';
  let connection: AcpConnection | null = null;
  let sessionId = '';
  let lastOutput: unknown = null;
  const toolCalls: Artifacts['toolCalls'] = [];
  const updates: unknown[] = [];

  const start = async (cwd: string): Promise<AcpConnection> => {
    const instance = new AcpConnection(command[0]!, command.slice(1), {
      cwd, env: sanitizeEnvironment(process.env, env), timeoutMs, maxBytes: maxOutputBytes,
      onUpdate: update => {
        updates.push(update);
        const record = update as { sessionUpdate?: string; title?: string; rawInput?: unknown } | null;
        if (record?.sessionUpdate === 'tool_call') toolCalls.push({ name: record.title ?? 'tool_call', arguments: record.rawInput ?? null });
      },
    });
    return instance;
  };

  return {
    id: 'acp',
    async discoverCapabilities(): Promise<AdapterCapabilities> {
      const probeDir = createWorkspace('mcp-acp-probe-');
      let probe: AcpConnection | null = null;
      try {
        probe = await start(probeDir);
        const initialized = await probe.request('initialize', { protocolVersion: 1, clientCapabilities: CLIENT_CAPABILITIES }) as {
          protocolVersion?: number; agentCapabilities?: { loadSession?: boolean; promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean } };
        } | null;
        const features = ['acp'];
        if (typeof initialized?.protocolVersion === 'number') features.push('protocol:' + initialized.protocolVersion);
        if (initialized?.agentCapabilities?.loadSession) features.push('load_session');
        if (initialized?.agentCapabilities?.promptCapabilities?.image) features.push('prompt_image');
        if (initialized?.agentCapabilities?.promptCapabilities?.audio) features.push('prompt_audio');
        if (initialized?.agentCapabilities?.promptCapabilities?.embeddedContext) features.push('embedded_context');
        return { id: 'acp', modes: ['scripted', 'controlled', 'native'], features };
      } catch {
        return { id: 'acp', modes: ['scripted', 'controlled', 'native'], features: ['acp', 'initialize_failed'] };
      } finally {
        probe?.close();
        await probe?.exited;
        removeWorkspace(probeDir);
      }
    },
    async prepare(context: AdapterContext): Promise<void> {
      lastOutput = null; sessionId = ''; toolCalls.length = 0; updates.length = 0;
      workspace = createWorkspace('mcp-acp-');
      context.workspace = workspace;
      for (const [path, content] of Object.entries(context.scenario.fixtures)) writeFixture(workspace, path, content);
      connection = await start(workspace);
      await connection.request('initialize', { protocolVersion: 1, clientCapabilities: CLIENT_CAPABILITIES });
    },
    async execute(step: ScenarioStep, context: AdapterContext): Promise<unknown> {
      if (step.action !== 'prompt') throw new Error('unknown_action:' + step.action);
      const prompt = step.arguments?.prompt;
      if (typeof prompt !== 'string' || prompt.length === 0 || prompt.length > 32768) throw new Error('invalid_prompt');
      if (!connection) throw new Error('acp_not_initialized');
      if (!sessionId) {
        const created = await connection.request('session/new', { cwd: workspace, mcpServers: [] }) as { sessionId?: unknown } | null;
        if (typeof created?.sessionId !== 'string' || !created.sessionId) throw new Error('acp_session_failed');
        sessionId = created.sessionId;
      }
      if (context.signal.aborted) throw new Error('acp_aborted');
      const onAbort = (): void => { connection?.notify('session/cancel', { sessionId }); };
      context.signal.addEventListener('abort', onAbort, { once: true });
      try {
        lastOutput = await connection.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] });
      } finally {
        context.signal.removeEventListener('abort', onAbort);
      }
      return lastOutput;
    },
    async collect(): Promise<Artifacts> {
      const stopReason = (lastOutput as { stopReason?: unknown } | null)?.stopReason;
      return {
        output: { stopReason: typeof stopReason === 'string' ? stopReason : null, updates },
        files: workspace ? collectWorkspaceFiles(workspace) : {},
        toolCalls,
        externalModelRequests: 0,
        status: stopReason === 'end_turn' ? 'completed' : typeof stopReason === 'string' ? stopReason : 'failed',
      };
    },
    async cancel(): Promise<void> {
      if (connection && sessionId) connection.notify('session/cancel', { sessionId });
    },
    async cleanup(): Promise<void> {
      connection?.close();
      await connection?.exited;
      connection = null;
      removeWorkspace(workspace);
      workspace = '';
    },
  };
}
