import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);
const EXECUTE = Symbol('execute');

/** Every migration in the repository, in the order a deployment applies them. */
export function migrationFiles() {
  return readdirSync(MIGRATIONS).filter(name => name.endsWith('.sql')).sort();
}

export function openDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  for (const name of migrationFiles()) sqlite.exec(readFileSync(new URL(name, MIGRATIONS), 'utf8'));
  return { sqlite, db: d1(sqlite) };
}

/** Minimal D1-compatible facade over node:sqlite, including transactional batch. */
export function d1(sqlite) {
  return {
    prepare(sql) {
      const statement = (...args) => ({
        bind(...values) { return statement(...values); },
        async first() { return sqlite.prepare(sql).get(...args) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...args) }; },
        async run() { return sqlite.prepare(sql).run(...args); },
        [EXECUTE]() { return sqlite.prepare(sql).all(...args); },
      });
      return statement();
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => ({ success: true, results: statement[EXECUTE]() }));
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
