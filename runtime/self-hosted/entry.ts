import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkerApp } from '../../src/app.ts';
import type { Env } from '../../src/types.ts';
import { b64 } from '../../src/util.ts';
import { sqliteDatabase, type SqliteDatabase } from './database.ts';
import { createLocalQueue, type LocalQueue } from './queue.ts';

/**
 * Self-hosted entry: the same shared core served over Node HTTP with a local
 * SQLite database and locally generated secrets. Loopback only by default.
 * Local identity for admin routes is the remaining S12-02 piece; Cloudflare
 * Access is not available here, so admin stays closed until then.
 */

export interface SelfHostedOptions {
  databasePath: string;
  port?: number;
  host?: string;
  publicUrl?: string;
  migrationsDirectory?: string;
  environment?: Record<string, string>;
  /** Required to bind a non-loopback interface (e.g. inside a container). */
  allowExternalBind?: boolean;
}

export interface SelfHostedServer {
  readonly url: string;
  readonly env: Env;
  close(): Promise<void>;
}

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export function applyMigrations(db: SqliteDatabase, directory = MIGRATIONS): string[] {
  const applied: string[] = [];
  for (const file of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(directory, file), 'utf8'));
    applied.push(file);
  }
  return applied;
}

export async function localEnvironment(publicUrl: string, databasePath: string, migrationsDirectory: string | undefined, queue: LocalQueue): Promise<Env> {
  const db = sqliteDatabase(databasePath);
  applyMigrations(db, migrationsDirectory);
  const keyring = b64(crypto.getRandomValues(new Uint8Array(32)));
  const base32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const totpSecret = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => base32[byte % 32]).join('');
  const cookieKey = b64(crypto.getRandomValues(new Uint8Array(36)));
  const pair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['encrypt', 'decrypt'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    MCP_DB: db,
    MCP_PUBLIC_URL: publicUrl,
    MCP_ACCESS_ISSUER: publicUrl + '/local-access',
    MCP_ACCESS_AUD: 'self-hosted',
    MCP_LOCAL_IDENTITY: 'enabled',
    MCP_TOTP_SECRET: totpSecret,
    MCP_COOKIE_KEY: cookieKey,
    MCP_KEYRING_JSON: JSON.stringify({ v1: keyring }),
    MCP_ACTIVE_ID: 'v1',
    MCP_INGEST_JWK: JSON.stringify(jwk),
    MCP_RUNTIME_KEY: b64(crypto.getRandomValues(new Uint8Array(32))),
    MCP_DISPATCH_QUEUE: queue,
  };
}

export async function startSelfHosted(options: SelfHostedOptions): Promise<SelfHostedServer> {
  const host = options.host ?? '127.0.0.1';
  if (!LOOPBACK.has(host) && options.allowExternalBind !== true) throw new TypeError('self_hosted_is_loopback_only');
  const port = options.port ?? 0;
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new TypeError('invalid_port');
  const app = createWorkerApp();
  const localQueue = createLocalQueue();
  let env: Env | null = null;
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
      const url = new URL(incoming.url ?? '/', env!.MCP_PUBLIC_URL);
      const body = incoming.method === 'GET' || incoming.method === 'HEAD' ? undefined : Buffer.concat(chunks);
      const request = new Request(url, {
        method: incoming.method, headers: incoming.headers as Record<string, string>, body,
      });
      const response = await app.fetch(request, env!);
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => { headers[key] = value; });
      outgoing.writeHead(response.status, headers);
      outgoing.end(Buffer.from(await response.arrayBuffer()));
      // Local dispatch: drain queued work through the same consumer the
      // Worker uses. Failures stay in the queue for the next drain.
      if (localQueue.size() > 0) {
        void localQueue.drain(batch => app.queue(batch, env!)).catch(() => {});
      }
    } catch {
      outgoing.writeHead(500, { 'content-type': 'application/json' });
      outgoing.end('{"error":"self_hosted_internal_error"}');
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const actualPort = (server.address() as AddressInfo).port;
  const publicUrl = options.publicUrl ?? `http://${host}:${actualPort}`;
  env = { ...await localEnvironment(publicUrl, options.databasePath, options.migrationsDirectory, localQueue), ...(options.environment ?? {}) };
  const readyEnv = env;
  return {
    url: publicUrl,
    env: readyEnv,
    async close(): Promise<void> {
      await new Promise<void>(resolve => server.close(() => resolve()));
      (readyEnv.MCP_DB as SqliteDatabase).close();
    },
  };
}
