import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startSelfHosted, type SelfHostedOptions } from './entry.ts';

/**
 * Command-line entry for self-hosted deployment. Defaults are loopback-only;
 * binding a container interface requires an explicit opt-in while the
 * published port stays loopback on the host (see compose.yaml).
 */

export interface ServeOptions {
  port: number;
  databasePath: string;
  host: string;
  allowExternalBind: boolean;
}

export function parseServeArgs(argv: string[], env: Record<string, string | undefined> = process.env): ServeOptions {
  const flags: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key || !key.startsWith('--') || value === undefined) throw new Error('invalid_arguments');
    flags[key.slice(2)] = value;
  }
  const port = Number(flags.port ?? env.MCP_PORT ?? 8787);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('invalid_port');
  const databasePath = flags.database ?? env.MCP_DATABASE_PATH ?? 'mcp-hub.db';
  if (typeof databasePath !== 'string' || !databasePath) throw new Error('invalid_database_path');
  const host = flags.host ?? env.MCP_HOST ?? '127.0.0.1';
  const allowExternalBind = (flags['allow-external-bind'] ?? env.MCP_ALLOW_EXTERNAL_BIND) === '1';
  return { port, databasePath, host, allowExternalBind };
}

export async function serve(argv: string[], env: Record<string, string | undefined> = process.env): Promise<void> {
  const options = parseServeArgs(argv, env);
  const server = await startSelfHosted(options as SelfHostedOptions);
  console.log('MCP Hub self-hosted listening at ' + server.url);
  await new Promise<void>(resolveStop => {
    process.once('SIGINT', resolveStop);
    process.once('SIGTERM', resolveStop);
  });
  await server.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await serve(process.argv.slice(2));
}
