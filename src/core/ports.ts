/** Infrastructure ports consumed by the core. Implementations live in adapters. */
export type DbValue = string | number | boolean | null | Uint8Array;

/** Row shape of the current database schema; domain modules narrow it. */
export interface DbRow {
  [column: string]: DbValue;
  id: string;
  owner: string;
  owner_kind: string;
  repo: string;
  title: string;
  body: string;
  enabled: number;
  key_id: string;
  iv: string;
  ciphertext: string;
  updated_at: number;
  client_id: string;
  client_name: string;
  redirect_uris: string;
  approved: number;
  allowed_owners: string;
  allow_write: number;
  allowed_resources: string;
  allowed_tools: string;
  grant_types: string;
  grant_id: string | null;
  resource: string;
  scope: string;
  expires_at: number;
  auth_version: number;
  token_auth_version: number;
  client_auth_version: number;
  grant_auth_version: number;
  absolute_expires_at: number | null;
  revoked_at: number | null;
  grant_revoked_at: number | null;
  grant_scope: string | null;
  used_at: number | null;
  result_json: string | null;
  status: string;
  code_challenge: string;
  redirect_uri: string;
  state: string;
  cookie_hash: string;
  hits: number;
  created_at: number;
}

export interface DatabaseStatement {
  bind(...values: DbValue[]): DatabaseStatement;
  first<T extends DbRow = DbRow>(): Promise<T | null>;
  all<T extends DbRow = DbRow>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean }>;
}

export interface Database {
  prepare(query: string): DatabaseStatement;
  batch(statements: DatabaseStatement[]): Promise<Array<{ success?: boolean; results?: DbRow[] }>>;
}

export interface QueuePort {
  send(body: unknown, options?: { contentType?: 'json' | 'text' | 'bytes' | 'v8'; delaySeconds?: number }): Promise<void>;
  sendBatch(messages: Array<{ body: unknown; contentType?: 'json' | 'text' | 'bytes' | 'v8'; delaySeconds?: number }>): Promise<void>;
}

export interface QueueMessagePort<T = unknown> {
  body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatchPort<T = unknown> {
  queue: string;
  messages: Array<QueueMessagePort<T>>;
}

export interface Clock {
  nowSeconds(): number;
  nowMillis(): number;
  isoNow(): string;
}

export interface RandomSource {
  bytes(length: number): Uint8Array;
  id(): string;
}

export interface NetworkPort {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface SealedCredential {
  keyId: string;
  iv: string;
  ciphertext: string;
}

export interface CredentialStore {
  seal(subject: string, secret: string): Promise<SealedCredential>;
  unseal(subject: string, sealed: SealedCredential): Promise<string>;
}
