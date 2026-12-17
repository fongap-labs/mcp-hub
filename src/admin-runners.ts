import type { Env } from './types.ts';
import { escapeHtml, html } from './util.ts';
import { getSession } from './admin.ts';
import { listRunners } from './control/runner-registry.ts';

/**
 * Read-only Runner and execution-resource view: capacity, availability,
 * live leases and dispatch backlog per runner. Credentials and token hashes
 * are never selected or rendered.
 */

export interface RunnerResourceRow {
  runnerId: string;
  displayName: string;
  availability: string;
  activeConcurrency: number;
  maxConcurrency: number;
  capabilities: readonly string[];
  activeLeases: number;
}

export function summarizeRunnerResources(
  runners: ReadonlyArray<{ runnerId: string; displayName: string; availability: string; activeConcurrency: number; maxConcurrency: number; capabilities: readonly string[] }>,
  activeLeases: ReadonlyMap<string, number>,
): RunnerResourceRow[] {
  return runners
    .map(runner => ({
      runnerId: runner.runnerId,
      displayName: runner.displayName,
      availability: runner.availability,
      activeConcurrency: runner.activeConcurrency,
      maxConcurrency: runner.maxConcurrency,
      capabilities: [...runner.capabilities].sort(),
      activeLeases: activeLeases.get(runner.runnerId) ?? 0,
    }))
    .sort((a, b) => a.runnerId.localeCompare(b.runnerId));
}

export async function runnersPage(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { 'Content-Type': 'application/json', Allow: 'GET' },
    });
  }
  if (!(await getSession(request, env))) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  const runners = await listRunners(env);
  const leaseRows = (await env.MCP_DB.prepare(
    'SELECT runner_id, COUNT(*) AS active FROM runner_leases WHERE released_at IS NULL AND expires_at>? GROUP BY runner_id',
  ).bind(nowSeconds).all()).results ?? [];
  const activeLeases = new Map(leaseRows.map(row => [String(row.runner_id), Number(row.active)]));
  const dispatchRows = (await env.MCP_DB.prepare(
    'SELECT status, COUNT(*) AS count FROM runner_dispatches GROUP BY status ORDER BY status',
  ).all()).results ?? [];
  const rows = summarizeRunnerResources(runners, activeLeases);
  const table = rows.map(row =>
    `<tr><td><strong>${escapeHtml(row.displayName)}</strong><div class="muted"><code>${escapeHtml(row.runnerId)}</code></div></td>` +
    `<td>${escapeHtml(row.availability)}</td><td>${row.activeConcurrency}/${row.maxConcurrency}</td>` +
    `<td>${row.activeLeases}</td><td>${escapeHtml(row.capabilities.join(', '))}</td></tr>`).join('');
  const dispatchSummary = dispatchRows.map(row => `${String(row.status)}=${String(row.count)}`).join(' · ') || 'none';
  const body = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Runners · MCP Hub</title><style>body{font-family:system-ui,sans-serif;margin:0;background:Canvas;color:CanvasText}',
    'main{width:min(940px,94vw);margin:4vh auto}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid GrayText;padding:.45rem;text-align:left}.muted{color:GrayText}</style>',
    '</head><body><main><h1>Runner 与执行资源</h1><p><a href="/admin">返回管理后台</a></p>',
    `<p class="muted">派发状态：${escapeHtml(dispatchSummary)}</p>`,
    '<table><thead><tr><th>Runner</th><th>可用性</th><th>并发</th><th>活动租约</th><th>能力</th></tr></thead><tbody>',
    table || '<tr><td colspan="5">尚无 Runner</td></tr>',
    '</tbody></table><p>只读视图：不显示令牌、哈希或任务正文。</p></main></body></html>',
  ].join('');
  return html(body, 200, { 'Cache-Control': 'no-store' });
}
