import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Artifacts, BenchmarkScenario, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';

/**
 * Direct mode: executes registered functions or tools with no agent, no
 * harness, no model and no API key. Handlers receive only their step, the
 * scenario and an isolated workspace.
 */
export type DirectHandler = (
  step: ScenarioStep,
  context: { scenario: BenchmarkScenario; workspace: string; signal: AbortSignal },
) => Promise<unknown> | unknown;

export interface DirectAdapterOptions {
  handlers: Record<string, DirectHandler>;
  /** Prefix for the isolated workspace; the OS temp directory is used. */
  workspacePrefix?: string;
}

function collectFiles(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      const relative = prefix === '' ? entry : prefix + '/' + entry;
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full, relative);
      else if (stat.isFile()) files[relative] = readFileSync(full, 'utf8');
    }
  };
  walk(root, '');
  return files;
}

export function createDirectAdapter({ handlers, workspacePrefix = 'mcp-benchmark-' }: DirectAdapterOptions): BenchmarkAdapter {
  if (!handlers || typeof handlers !== 'object' || Object.keys(handlers).length === 0) {
    throw new TypeError('direct_adapter_requires_handlers');
  }
  for (const [action, handler] of Object.entries(handlers)) {
    if (!action || typeof handler !== 'function') throw new TypeError('invalid_direct_handler');
  }
  let workspace = '';
  const toolCalls: Array<{ name: string; arguments: unknown }> = [];
  let lastOutput: unknown;

  return {
    id: 'direct',
    async discoverCapabilities(): Promise<AdapterCapabilities> {
      return { id: 'direct', modes: ['direct'], features: ['functions', 'filesystem', 'fixtures'] };
    },
    async prepare(context: AdapterContext): Promise<void> {
      toolCalls.length = 0;
      lastOutput = undefined;
      workspace = mkdtempSync(join(tmpdir(), workspacePrefix));
      context.workspace = workspace;
      for (const [path, content] of Object.entries(context.scenario.fixtures)) {
        const target = join(workspace, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
      }
    },
    async execute(step: ScenarioStep, context: AdapterContext): Promise<unknown> {
      const handler = handlers[step.action];
      if (!handler) throw new Error('unknown_action:' + step.action);
      toolCalls.push({ name: step.action, arguments: step.arguments ?? {} });
      lastOutput = await handler(step, context);
      return lastOutput;
    },
    async collect(): Promise<Artifacts> {
      return {
        output: lastOutput,
        files: workspace ? collectFiles(workspace) : {},
        toolCalls: [...toolCalls],
        externalModelRequests: 0,
        status: 'completed',
      };
    },
    async cancel(): Promise<void> { /* direct handlers are synchronous or bounded by the runner */ },
    async cleanup(): Promise<void> {
      if (workspace) rmSync(workspace, { recursive: true, force: true });
      workspace = '';
    },
  };
}
