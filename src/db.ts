import type { D1Database, D1Statement, DbRow } from './types.ts';

export interface BatchResult {
  success?: boolean;
  results?: DbRow[];
}

/** Run statements as one D1 batch when the binding supports it. D1's batch is
 *  transactional; minimal adapters (older mocks, embedded test databases)
 *  without it fall back to sequential execution, which is not atomic but keeps
 *  their observable behavior unchanged. Production always provides batch. */
export async function runBatch(db: D1Database, statements: D1Statement[]): Promise<BatchResult[]> {
  if (typeof db.batch === 'function') return db.batch(statements);
  const results: BatchResult[] = [];
  for (const statement of statements) results.push({ success: true, results: (await statement.all()).results });
  return results;
}
