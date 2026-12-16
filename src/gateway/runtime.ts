import type { Env } from '../types.ts';
import type { McpServer } from './types.ts';
import type { ExecutionEngine, PolicyEngine } from '../core/contracts.ts';
import type { RandomSource } from '../core/ports.ts';
import { ConnectorRegistry, DefaultExecutionEngine } from '../core/execution.ts';
import { DefaultPolicyEngine } from '../core/policy.ts';
import { createGitHubConnector } from '../connectors/github.ts';
import { ModuleConnector } from '../connectors/module-connector.ts';
import { keyringCredentialStore } from '../adapters/cloudflare.ts';
import { cryptoRandom, fetchNetwork, systemClock } from '../adapters/platform.ts';

/** Per-request composition root for one MCP server. */
export interface McpRuntime {
  policy: PolicyEngine;
  execution: ExecutionEngine;
  random: RandomSource;
}

export function createServerRuntime(env: Env, server: McpServer, random: RandomSource = cryptoRandom): McpRuntime {
  const policy = new DefaultPolicyEngine();
  const connector = server.module.id === 'github'
    ? createGitHubConnector(server, env, keyringCredentialStore(env), { clock: systemClock, network: fetchNetwork })
    : new ModuleConnector(server, env, { clock: systemClock, network: fetchNetwork });
  const connectors = new ConnectorRegistry().register(connector);
  return { policy, execution: new DefaultExecutionEngine(connectors, policy), random };
}
