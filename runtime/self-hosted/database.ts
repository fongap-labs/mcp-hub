import { DatabaseSync } from 'node:sqlite';
import type { Database, DatabaseStatement, DbRow, DbValue } from '../../src/core/ports.ts';

/** node:sqlite adapter for the platform-neutral Database port. */
export interface SqliteDatabase extends Database {
  exec(sql: string): void;
  close(): void;
}

function normalize(values: readonly DbValue[]): Array<string | number | null | bigint | Uint8Array> {
  return values.map(value => {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value instanceof Uint8Array) return value;
    return value as string | number | null | bigint;
  });
}

export function sqliteDatabase(path: string): SqliteDatabase {
  if (typeof path !== 'string' || !path) throw new TypeError('database_path_required');
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  const prepare = (query: string): DatabaseStatement => {
    if (typeof query !== 'string' || !query) throw new TypeError('invalid_query');
    let params: DbValue[] = [];
    const statement: DatabaseStatement = {
      bind(...values: DbValue[]) { params = values; return statement; },
      async first<T extends DbRow = DbRow>(): Promise<T | null> {
        return (db.prepare(query).get(...normalize(params)) as T | undefined) ?? null;
      },
      async all<T extends DbRow = DbRow>() {
        return { results: db.prepare(query).all(...normalize(params)) as T[] };
      },
      async run() {
        db.prepare(query).run(...normalize(params));
        return { success: true };
      },
    };
    return statement;
  };
  return {
    prepare,
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    exec(sql: string) { db.exec(sql); },
    close() { db.close(); },
  };
}
