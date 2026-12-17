import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { processMcp } from '../../../src/gateway/router.ts';
import type { McpModule, McpServer } from '../../../src/gateway/types.ts';
import type { Env, McpAuth } from '../../../src/types.ts';
import { createDirectAdapter } from '../adapters/direct.ts';
import { loadFixtureScenarios } from '../fixtures/loader.ts';
import { fixtureHandlers } from '../fixtures/tools.ts';
import { runScenario } from '../core/runner.ts';

/**
 * Local MCP entry for the benchmark. It runs in the trusted runtime only,
 * listens on loopback and requires a bearer token. Running scenarios here
 * means direct, model-free execution; private-node scenarios stay Blocked.
 */

export interface BenchmarkMcpServerOptions {
  token: string;
  fixturesDirectory: string;
  host?: string;
  port?: number;
}

export interface BenchmarkMcpServer {
  readonly baseUrl: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const TOOLS = Object.freeze([
  {
    name: 'benchmark_list_scenarios',
    description: 'List the built-in benchmark scenarios with category and requirements.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'benchmark_run_scenario',
    description: 'Run one benchmark scenario in direct (model-free) mode and return its result.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 1, maxLength: 128 } },
      required: ['id'], additionalProperties: false,
    },
  },
] as const);

const TOOL_IDS = TOOLS.map(tool => 'benchmark:' + tool.name);

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function createBenchmarkMcpServer({ token, fixturesDirectory, host = '127.0.0.1', port = 0 }: BenchmarkMcpServerOptions): BenchmarkMcpServer {
  if (typeof token !== 'string' || token.length < 16) throw new TypeError('benchmark_token_required');
  if (!LOOPBACK.has(host)) throw new TypeError('benchmark_mcp_is_loopback_only');
  const expected = digest(token);
  const auth: McpAuth = {
    clientId: 'benchmark-local', scopes: ['mcp:read'], allowedOwners: [],
    allowedResources: ['default'], allowedTools: [...TOOL_IDS], authVersion: 0,
  };
  const module: McpModule = {
    id: 'benchmark',
    description: 'MCP Hub agent benchmark (local, loopback only).',
    instructions: 'List and run deterministic benchmark scenarios. Execution happens in the trusted runtime.',
    endpoints: [{
      id: 'default', path: '/', resourcePath: '',
      metadataPath: '/.well-known/oauth-protected-resource', name: 'benchmark', title: 'Benchmark',
    }],
    listTools: () => TOOLS,
    callTool: async (name, args) => {
      if (name === 'benchmark_list_scenarios') {
        return {
          scenarios: loadFixtureScenarios(fixturesDirectory).map(scenario => ({
            id: scenario.id, category: scenario.category, version: scenario.version, requirements: scenario.requirements,
          })),
        };
      }
      if (name === 'benchmark_run_scenario') {
        const id = args.id;
        const scenario = loadFixtureScenarios(fixturesDirectory).find(entry => entry.id === id);
        if (!scenario) throw new Error('unknown_scenario');
        if (scenario.requirements.length > 0) return { status: 'Blocked', requirements: scenario.requirements };
        return runScenario(scenario, createDirectAdapter({ handlers: fixtureHandlers }));
      }
      throw new Error('unknown tool');
    },
  };
  const server: McpServer = { ...module.endpoints[0]!, module };
  let http: Server | null = null;

  const authorized = (header: string | undefined): boolean => {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    return timingSafeEqual(digest(header.slice(7)), expected);
  };

  return {
    get baseUrl(): string {
      const address = http?.address() as AddressInfo | null;
      if (!address) throw new Error('benchmark_mcp_not_started');
      return 'http://' + host + ':' + address.port + '/';
    },
    async start(): Promise<void> {
      if (http) return;
      http = createServer(async (incoming, outgoing) => {
        if (incoming.method !== 'POST' || !authorized(incoming.headers.authorization)) {
          outgoing.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer' });
          outgoing.end('{"error":"unauthorized"}');
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of incoming) {
          size += (chunk as Buffer).byteLength;
          if (size > 1048576) { outgoing.writeHead(413); outgoing.end(); return; }
          chunks.push(chunk as Buffer);
        }
        const request = new Request('http://' + host + ':' + (http!.address() as AddressInfo).port + (incoming.url ?? '/'), {
          method: 'POST', headers: incoming.headers as Record<string, string>, body: Buffer.concat(chunks),
        });
        // The benchmark module needs no deployment environment; the MCP entry
        // supplies an empty one rather than ambient Worker bindings.
        const response = await processMcp(request, {} as Env, auth, server);
        const headers: Record<string, string> = {};
        response.headers.forEach((value, key) => { headers[key] = value; });
        outgoing.writeHead(response.status, headers);
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      });
      await new Promise<void>((resolve, reject) => {
        http!.once('error', reject);
        http!.listen(port, host, () => resolve());
      });
    },
    async stop(): Promise<void> {
      if (!http) return;
      const closing = http;
      http = null;
      await new Promise<void>(resolve => closing.close(() => resolve()));
    },
  };
}
