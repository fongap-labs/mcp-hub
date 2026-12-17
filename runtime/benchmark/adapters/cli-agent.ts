import { spawn } from 'node:child_process';
import type { Artifacts, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';
import { collectWorkspaceFiles, createWorkspace, removeWorkspace, writeFixture } from './workspace.ts';
import { sanitizeEnvironment } from './cli.ts';

/**
 * Generic CLI agent adapter. It works with any command-line agent and never
 * infers capabilities from a product name: discovery runs `--version`, and the
 * prompt is submitted to an isolated workspace with a sanitized environment.
 */

export interface CliAgentOptions {
  command: readonly string[];
  /** `stdin` (default) writes the prompt to the process; `argv` appends it. */
  promptMode?: 'stdin' | 'argv';
  maxOutputBytes?: number;
  env?: Record<string, string>;
  timeoutMs?: number;
}

interface ProcessResult { exitCode: number; stdout: string; stderr: string }

function runProcess(file: string, args: readonly string[], options: {
  cwd: string; env: Record<string, string>; input?: string; signal?: AbortSignal; timeoutMs: number; maxBytes: number;
}): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env, windowsHide: true });
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    let size = 0, settled = false;
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error('agent_timeout')), options.timeoutMs);
    const onAbort = (): void => fail(new Error('agent_aborted'));
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const collect = (target: Buffer[]) => (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > options.maxBytes) { fail(new Error('agent_output_too_large')); return; }
      target.push(chunk);
    };
    child.stdout.on('data', collect(stdout));
    child.stderr.on('data', collect(stderr));
    child.on('error', () => fail(new Error('agent_unavailable')));
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode: typeof code === 'number' ? code : 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    if (options.input !== undefined) child.stdin.write(options.input);
    child.stdin.end();
  });
}

export function createCliAgentAdapter({
  command, promptMode = 'stdin', maxOutputBytes = 262144, env = {}, timeoutMs = 120000,
}: CliAgentOptions): BenchmarkAdapter {
  if (!Array.isArray(command) || command.length === 0 || !command.every(part => typeof part === 'string' && part)) {
    throw new TypeError('invalid_agent_command');
  }
  if (promptMode !== 'stdin' && promptMode !== 'argv') throw new TypeError('invalid_prompt_mode');
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1024 || maxOutputBytes > 4 * 1024 * 1024) {
    throw new TypeError('invalid_max_output');
  }
  let workspace = '';
  const executions: ProcessResult[] = [];

  return {
    id: 'cli-agent',
    async discoverCapabilities(): Promise<AdapterCapabilities> {
      const probeDir = createWorkspace('mcp-agent-probe-');
      try {
        const result = await runProcess(command[0]!, [...command.slice(1), '--version'], {
          cwd: probeDir, env: sanitizeEnvironment(process.env, env), timeoutMs: 15000, maxBytes: 65536,
        });
        const version = result.stdout.trim().split('\n')[0]?.slice(0, 60);
        return {
          id: 'cli-agent', modes: ['scripted', 'controlled', 'native'],
          features: ['cli', ...(result.exitCode === 0 && version ? ['version:' + version] : ['version_unavailable']), 'prompt:' + promptMode],
        };
      } catch {
        return { id: 'cli-agent', modes: ['scripted', 'controlled', 'native'], features: ['cli', 'version_unavailable'] };
      } finally {
        removeWorkspace(probeDir);
      }
    },
    async prepare(context: AdapterContext): Promise<void> {
      executions.length = 0;
      workspace = createWorkspace();
      context.workspace = workspace;
      for (const [path, content] of Object.entries(context.scenario.fixtures)) writeFixture(workspace, path, content);
    },
    async execute(step: ScenarioStep, context: AdapterContext): Promise<unknown> {
      if (step.action !== 'prompt') throw new Error('unknown_action:' + step.action);
      const prompt = step.arguments?.prompt;
      if (typeof prompt !== 'string' || prompt.length === 0 || prompt.length > 32768) throw new Error('invalid_prompt');
      const result = await runProcess(command[0]!, promptMode === 'argv' ? [...command.slice(1), prompt] : command.slice(1), {
        cwd: workspace,
        env: sanitizeEnvironment(process.env, env),
        input: promptMode === 'stdin' ? prompt : undefined,
        signal: context.signal,
        timeoutMs,
        maxBytes: maxOutputBytes,
      });
      executions.push(result);
      return result;
    },
    async collect(): Promise<Artifacts> {
      const last = executions[executions.length - 1];
      return {
        output: last ?? null,
        files: workspace ? collectWorkspaceFiles(workspace) : {},
        toolCalls: [],
        externalModelRequests: 0,
        status: last && last.exitCode === 0 ? 'completed' : 'failed',
      };
    },
    async cancel(): Promise<void> { /* the run signal terminates the child */ },
    async cleanup(): Promise<void> { removeWorkspace(workspace); workspace = ''; },
  };
}
