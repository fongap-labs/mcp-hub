import type { BenchmarkAdapter } from './types.ts';
import { createCliAgentAdapter, type CliAgentOptions } from './cli-agent.ts';

/**
 * Declarative presets for agent CLIs. A profile is only a default command
 * line: every part can be overridden, and capabilities are still discovered
 * by actually probing the executable. Nothing is inferred from a product
 * name, so a renamed or relocated binary simply fails the probe.
 *
 * Delta configuration: the entry point is `command[0]`, extra arguments go
 * into `command`, and branch/version/kernel selectors are ordinary `env`
 * entries. No product-specific environment variable is invented here.
 */

export interface AgentProfile {
  id: string;
  description: string;
  command: readonly string[];
  promptMode: 'stdin' | 'argv';
  env: Record<string, string>;
}

export interface AgentProfileOverride {
  command?: readonly string[];
  promptMode?: 'stdin' | 'argv';
  env?: Record<string, string>;
}

const PROFILES: readonly AgentProfile[] = Object.freeze([
  Object.freeze({
    id: 'delta', description: 'Delta agent; entry point, branch, kernel and version come from command/env overrides.',
    command: Object.freeze(['delta']), promptMode: 'stdin', env: Object.freeze({}),
  }),
  Object.freeze({
    id: 'codex', description: 'OpenAI Codex CLI in non-interactive exec mode.',
    command: Object.freeze(['codex', 'exec']), promptMode: 'argv', env: Object.freeze({}),
  }),
  Object.freeze({
    id: 'claude-code', description: 'Claude Code in print mode.',
    command: Object.freeze(['claude', '-p']), promptMode: 'argv', env: Object.freeze({}),
  }),
  Object.freeze({
    id: 'opencode', description: 'OpenCode non-interactive run.',
    command: Object.freeze(['opencode', 'run']), promptMode: 'argv', env: Object.freeze({}),
  }),
  Object.freeze({
    id: 'deepseek-harness', description: 'DeepSeek Harness CLI.',
    command: Object.freeze(['dsh']), promptMode: 'stdin', env: Object.freeze({}),
  }),
]);

function validCommand(command: unknown): command is readonly string[] {
  return Array.isArray(command) && command.length > 0 && command.every(part => typeof part === 'string' && part.length > 0);
}

export function listAgentProfiles(): AgentProfile[] {
  return PROFILES.map(profile => ({ ...profile, command: [...profile.command], env: { ...profile.env } }));
}

export function resolveAgentProfile(id: string, override: AgentProfileOverride = {}): AgentProfile {
  const base = PROFILES.find(profile => profile.id === id);
  if (!base) throw new TypeError('unknown_agent_profile:' + String(id));
  const command = override.command ?? base.command;
  if (!validCommand(command)) throw new TypeError('invalid_agent_command');
  const promptMode = override.promptMode ?? base.promptMode;
  if (promptMode !== 'stdin' && promptMode !== 'argv') throw new TypeError('invalid_prompt_mode');
  const env = { ...base.env, ...(override.env ?? {}) };
  if (Object.entries(env).some(([key, value]) => !key || typeof value !== 'string')) throw new TypeError('invalid_agent_env');
  return { id: base.id, description: base.description, command: [...command], promptMode, env };
}

/** Builds a generic CLI adapter from a named profile plus explicit overrides. */
export function createAgentProfileAdapter(
  id: string,
  override: AgentProfileOverride & Pick<CliAgentOptions, 'maxOutputBytes' | 'timeoutMs'> = {},
): BenchmarkAdapter {
  const profile = resolveAgentProfile(id, override);
  return createCliAgentAdapter({
    command: profile.command,
    promptMode: profile.promptMode,
    env: profile.env,
    maxOutputBytes: override.maxOutputBytes,
    timeoutMs: override.timeoutMs,
  });
}
