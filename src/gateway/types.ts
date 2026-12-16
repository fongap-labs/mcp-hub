import type { Env, McpAuth, DataObject } from '../types.ts';
import type { CredentialProvider, ProgressReporter, ToolRisk } from '../core/contracts.ts';
import type { Clock, NetworkPort } from '../core/ports.ts';

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Declared by the tool itself; results are validated against it. */
  outputSchema?: Record<string, unknown>;
  /** Declared by the tool itself; defaults to read when omitted. */
  risk?: ToolRisk;
  /** Per-call limit in milliseconds; the gateway bounds it. */
  timeoutMs?: number;
}

/** Request-scoped capabilities handed to a connector implementation. */
export interface ConnectorRuntime {
  credentials?: CredentialProvider;
  clock?: Clock;
  network?: NetworkPort;
  /** Aborted when the client disconnects from the response stream. */
  signal?: AbortSignal;
  /** Present only when the caller opted in with a progress token. */
  reportProgress?: ProgressReporter;
}

export interface McpEndpointDefinition {
  readonly id: string;
  readonly path: string;
  readonly resourcePath: string;
  readonly metadataPath: string;
  readonly name: string;
  readonly title: string;
}

export interface McpResource {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceTemplate {
  uriTemplate: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceContent {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

export interface McpPromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface McpPrompt {
  name: string;
  description?: string;
  arguments?: readonly McpPromptArgument[];
}

export interface McpPromptMessage {
  role: 'user' | 'assistant';
  content: { type: 'text'; text: string };
}

export interface McpPromptResult {
  description?: string;
  messages: readonly McpPromptMessage[];
}

export interface McpModule {
  readonly id: string;
  readonly description: string;
  readonly instructions: string;
  readonly endpoints: readonly McpEndpointDefinition[];
  readonly listTools: (env: Env, auth: McpAuth) => readonly McpTool[];
  readonly callTool: (name: string, args: DataObject, env: Env, auth: McpAuth, runtime?: ConnectorRuntime) => Promise<unknown>;
  /** Optional primitives: declared only when the module actually implements them. */
  readonly listResources?: (env: Env, auth: McpAuth) => readonly McpResource[] | Promise<readonly McpResource[]>;
  readonly listResourceTemplates?: (env: Env, auth: McpAuth) => readonly McpResourceTemplate[] | Promise<readonly McpResourceTemplate[]>;
  readonly readResource?: (uri: string, env: Env, auth: McpAuth) => Promise<{ contents: readonly McpResourceContent[] }>;
  readonly listPrompts?: (env: Env, auth: McpAuth) => readonly McpPrompt[] | Promise<readonly McpPrompt[]>;
  readonly getPrompt?: (name: string, args: Record<string, string>, env: Env, auth: McpAuth) => Promise<McpPromptResult>;
}

export interface McpServer extends McpEndpointDefinition {
  readonly module: McpModule;
}
