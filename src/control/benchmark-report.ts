import type { Env } from '../types.ts';
import { equals, json } from '../util.ts';
import { getSession } from '../admin.ts';

/**
 * Benchmark report exchange between the trusted Runtime and the Hub.
 *
 * The Runtime renders the self-contained HTML report from real results and
 * submits it with the Hub Runtime key. The Hub only validates and stores it;
 * `/admin/benchmark` serves the stored document under a script-free CSP.
 */

export const MAX_REPORT_BYTES = 524288;

/** Returns a stable reason code, or null when the document is acceptable. */
export function validateBenchmarkHtml(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return 'invalid_html';
  if (new TextEncoder().encode(value).byteLength > MAX_REPORT_BYTES) return 'report_too_large';
  if (!/^\s*<!doctype html>/i.test(value)) return 'invalid_html';
  if (/<(script|iframe|object|embed|form)\b/i.test(value)) return 'forbidden_element';
  if (/\son[a-z]+\s*=/i.test(value)) return 'forbidden_event_handler';
  if (/\b(href|src|action|formaction)\s*=\s*["']?\s*(https?:)?\/\//i.test(value)) return 'external_reference';
  if (/javascript:|data:text\/html/i.test(value)) return 'forbidden_scheme';
  return null;
}

export async function submitBenchmarkReport(request: Request, env: Env): Promise<Response> {
  if (typeof env.MCP_RUNTIME_KEY !== 'string' || env.MCP_RUNTIME_KEY.length < 32) {
    return json({ error: 'benchmark_unavailable' }, 503);
  }
  if (!(await equals(request.headers.get('Authorization') || '', `Bearer ${env.MCP_RUNTIME_KEY}`))) {
    return json({ error: 'Unauthorized' }, 401);
  }
  let payload: unknown;
  try { payload = await request.json(); } catch { return json({ error: 'Invalid request' }, 400); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json({ error: 'Invalid request' }, 400);
  const { environment, html } = payload as Record<string, unknown>;
  if (typeof environment !== 'string' || !environment.trim() || environment.length > 200) {
    return json({ error: 'Invalid environment' }, 400);
  }
  if (typeof html !== 'string') return json({ error: 'invalid_html' }, 400);
  const problem = validateBenchmarkHtml(html);
  if (problem) return json({ error: problem }, 400);
  await env.MCP_DB.prepare(
    'INSERT INTO benchmark_reports(id,environment,html,created_at) VALUES(?,?,?,?) ' +
    'ON CONFLICT(id) DO UPDATE SET environment=excluded.environment,html=excluded.html,created_at=excluded.created_at',
  ).bind('latest', environment, html, Math.floor(Date.now() / 1000)).run();
  return json({ ok: true });
}

const PLACEHOLDER = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Benchmark</title></head>' +
  '<body><main><h1>Benchmark 报告</h1><p>尚未收到可信 Runtime 提交的报告。</p><p><a href="/admin">返回管理后台</a></p></main></body></html>';

export async function benchmarkReportPage(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  // Access protects the path; the local TOTP session protects the report.
  if (!(await getSession(request, env))) return json({ error: 'Unauthorized' }, 401);
  const row = await env.MCP_DB.prepare('SELECT html,environment,created_at FROM benchmark_reports WHERE id=?')
    .bind('latest').first();
  if (!row) {
    return new Response(PLACEHOLDER, {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return new Response(String(row.html), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // The stored document is validated to contain no scripts; the CSP is
      // defense in depth if validation ever misses something.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
