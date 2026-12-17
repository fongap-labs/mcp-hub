import type { Artifacts, BenchmarkScenario, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';
import { collectWorkspaceFiles, createWorkspace, removeWorkspace, writeFixture } from './workspace.ts';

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
      workspace = createWorkspace(workspacePrefix);
      context.workspace = workspace;
      for (const [path, content] of Object.entries(context.scenario.fixtures)) writeFixture(workspace, path, content);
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
        files: workspace ? collectWorkspaceFiles(workspace) : {},
        toolCalls: [...toolCalls],
        externalModelRequests: 0,
        status: 'completed',
      };
    },
    async cancel(): Promise<void> { /* direct handlers are bounded by the run signal */ },
    async cleanup(): Promise<void> {
      removeWorkspace(workspace);
      workspace = '';
    },
  };
}
