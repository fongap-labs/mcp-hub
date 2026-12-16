import type { Env, McpAuth, DataObject } from '../types.ts';
import type { CredentialProvider, ToolRisk } from '../core/contracts.ts';
import type { Clock, NetworkPort } from '../core/ports.ts';

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Declared by the tool itself; results are validated against it. */
  outputSchema?: Record<string, unknown>;
  /** Declared by the tool itself; defaults to read when omitted. */
  risk?: ToolRisk;
}

/** Request-scoped capabilities handed to a connector implementation. */
export interface ConnectorRuntime {
  credentials?: CredentialProvider;
  clock?: Clock;
  network?: NetworkPort;
  /** Aborted when the client disconnects from the response stream. */
  signal?: AbortSignal;
}

export interface McpEndpointDefinition {
  readonly id: string;
  readonly path: string;
  readonly resourcePath: string;
  readonly metadataPath: string;
  readonly name: string;
  readonly title: string;
}

export interface McpModule {
  readonly id: string;
  readonly description: string;
  readonly instructions: string;
  readonly endpoints: readonly McpEndpointDefinition[];
  readonly listTools: (env: Env, auth: McpAuth) => readonly McpTool[];
  readonly callTool: (name: string, args: DataObject, env: Env, auth: McpAuth, runtime?: ConnectorRuntime) => Promise<unknown>;
}

export interface McpServer extends McpEndpointDefinition {
  readonly module: McpModule;
}
