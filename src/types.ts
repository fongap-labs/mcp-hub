import type { Database, DatabaseStatement, QueueBatchPort, QueueMessagePort, QueuePort } from './core/ports.ts';

/** Compatibility aliases: the concrete binding names stay stable while the
 *  contracts live in core/ports.ts. */
export type { DbValue, DbRow } from './core/ports.ts';
export type D1Database = Database;
export type D1Statement = DatabaseStatement;
export type QueueProducer = QueuePort;
export type QueueMessage<T = unknown> = QueueMessagePort<T>;
export type QueueBatch<T = unknown> = QueueBatchPort<T>;

/** Worker bindings and request-scoped data. */
export interface Env {
  MCP_DB: Database;
  MCP_PUBLIC_URL: string;
  GMC_WRITE_MODE?: 'disabled' | 'approval';
  GMC_CONTENT_MODE?: 'disabled' | 'enabled';
  MCP_OAUTH_TTL?: string;
  MCP_BUILD_SHA?: string;
  MCP_ACCESS_ISSUER: string;
  MCP_ACCESS_AUD: string;
  MCP_AUTH_MODE?: 'access-totp' | 'cloudflare-mfa';
  /** Self-hosted loopback deployments have no Cloudflare Access; the existing
   *  TOTP session protects /admin instead. Only honored for loopback URLs. */
  MCP_LOCAL_IDENTITY?: 'enabled';
  MCP_TOTP_SECRET: string;
  MCP_COOKIE_KEY: string;
  MCP_KEYRING_JSON: string;
  MCP_ACTIVE_ID: string;
  MCP_INGEST_JWK: string;
  MCP_RUNTIME_KEY?: string;
  MCP_DISPATCH_QUEUE?: QueuePort;
  /** Offline/air-gapped operation: no implicit outbound network or central queue. */
  MCP_ISOLATED_MODE?: 'enabled';
}
export interface McpAuth {
  clientId: string;
  scopes: string[];
  allowedOwners: string[];
  allowedResources: string[];
  allowedTools: string[];
  authVersion: number;
}
export interface AdminSession {
  exp: number;
  csrf: string;
}
export type DataObject = Record<string, unknown>;
export function asObject(value: unknown): DataObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid object');
  }
  return value as DataObject;
}
