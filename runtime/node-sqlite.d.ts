/**
 * Minimal ambient declaration for the Node built-in `node:sqlite` module.
 * The installed @types/node (18.x, transitive via wrangler) predates it.
 * Remove this file once the Node type package is upgraded through the
 * central dependency process. Only the API used by the runtime journal is
 * declared; unknown surface stays unavailable on purpose.
 */
declare module 'node:sqlite' {
  export interface StatementResultingChanges {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }
  export interface StatementSync {
    run(...params: unknown[]): StatementResultingChanges;
    get<T = unknown>(...params: unknown[]): T | undefined;
    all<T = unknown>(...params: unknown[]): T[];
    iterate<T = unknown>(...params: unknown[]): IterableIterator<T>;
  }
  export interface DatabaseSyncOptions {
    open?: boolean;
    readOnly?: boolean;
    enableForeignKeyConstraints?: boolean;
    timeout?: number;
  }
  export class DatabaseSync {
    constructor(path: string, options?: DatabaseSyncOptions);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
