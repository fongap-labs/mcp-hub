import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Artifacts, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';
import { collectWorkspaceFiles, createWorkspace, removeWorkspace, writeFixture } from './workspace.ts';

const execFileAsync = promisify(execFile);

export interface CliAdapterOptions {
  /** Executable and fixed leading arguments, e.g. ['node', 'app.js']. */
  command: readonly string[];
  maxOutputBytes?: number;
  /** Extra environment for every invocation (applied after sanitization). */
  env?: Record<string, string>;
}

/**
 * Removes credential-carrying variables inherited from the host so a
 * model-free benchmark cannot accidentally reach a real model service.
 * Variables a scenario passes explicitly are the test author's decision.
 */
export function sanitizeEnvironment(
  base: Record<string, string | undefined>,
  explicit: Record<string, string> = {},
): Record<string, string> {
  const denied = /(API_KEY|ACCESS_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PRIVATE_KEY|(^|_)KEY($|_))/i;
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || denied.test(key)) continue;
    output[key] = value;
  }
  return { ...output, ...explicit };
}

export function createCliAdapter({ command, maxOutputBytes = 262144, env = {} }: CliAdapterOptions): BenchmarkAdapter {
  if (!Array.isArray(command) || command.length === 0 || !command.every(part => typeof part === 'string' && part)) {
    throw new TypeError('invalid_cli_command');
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 4 * 1024 * 1024) {
    throw new TypeError('invalid_max_output_bytes');
  }
  let workspace = '';
  const toolCalls: Array<{ name: string; arguments: unknown }> = [];
  const executions: Array<{ exitCode: number; stdout: string; stderr: string }> = [];

  return {
    id: 'cli',
    async discoverCapabilities(): Promise<AdapterCapabilities> {
      return { id: 'cli', modes: ['direct', 'scripted'], features: ['process', 'stdout', 'filesystem'] };
    },
    async prepare(context: AdapterContext): Promise<void> {
      toolCalls.length = 0;
      executions.length = 0;
      workspace = createWorkspace();
      context.workspace = workspace;
      for (const [path, content] of Object.entries(context.scenario.fixtures)) writeFixture(workspace, path, content);
    },
    async execute(step: ScenarioStep, context: AdapterContext): Promise<unknown> {
      if (step.action !== 'run') throw new Error('unknown_action:' + step.action);
      const args = step.arguments ?? {};
      const extraArgs = Array.isArray(args.args) ? args.args.map(String) : [];
      const explicitEnv = args.env && typeof args.env === 'object' && !Array.isArray(args.env)
        ? Object.fromEntries(Object.entries(args.env).map(([key, value]) => [key, String(value)])) : {};
      toolCalls.push({ name: step.action, arguments: args });
      try {
        const { stdout, stderr } = await execFileAsync(command[0]!, [...command.slice(1), ...extraArgs], {
          cwd: workspace,
          env: sanitizeEnvironment(process.env, { ...env, ...explicitEnv }),
          maxBuffer: maxOutputBytes,
          timeout: context.scenario.timeoutMs,
          signal: context.signal,
          windowsHide: true,
        });
        const result = { exitCode: 0, stdout, stderr };
        executions.push(result);
        return result;
      } catch (error) {
        const failure = error as { code?: number | string; stdout?: string; stderr?: string; killed?: boolean };
        if (failure.killed) throw new Error('cli_timeout');
        const result = {
          exitCode: typeof failure.code === 'number' ? failure.code : 1,
          stdout: failure.stdout ?? '', stderr: failure.stderr ?? '',
        };
        executions.push(result);
        return result;
      }
    },
    async collect(): Promise<Artifacts> {
      const last = executions[executions.length - 1];
      return {
        output: executions,
        files: workspace ? collectWorkspaceFiles(workspace) : {},
        toolCalls: [...toolCalls],
        externalModelRequests: 0,
        status: last && last.exitCode === 0 ? 'completed' : 'failed',
      };
    },
    async cancel(): Promise<void> { /* the run signal terminates the child process */ },
    async cleanup(): Promise<void> { removeWorkspace(workspace); workspace = ''; },
  };
}
