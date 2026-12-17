import type { Env } from './types.ts';
import { escapeHtml, html } from './util.ts';
import { getSession } from './admin.ts';
import { approvalArgumentsDigest, verifyApprovalBinding } from './approval.ts';

/**
 * Read-only approval management view. Each pending request is re-verified
 * against its stored binding before an operator may approve it; expired or
 * invalidated rows are shown as such. No task bodies or credentials appear.
 */

export interface ApprovalRowView {
  id: string;
  clientId: string;
  owner: string;
  repo: string;
  title: string;
  status: string;
  expiresAt: number;
}

export interface BindingView { valid: boolean; reason?: string }

export function approvalRowState(row: ApprovalRowView, binding: BindingView, now: number): string {
  if (row.status === 'pending' && row.expiresAt <= now) return 'expired';
  if (row.status === 'pending' && !binding.valid) return 'invalid:' + (binding.reason ?? 'unknown');
  return row.status;
}

export async function approvalsPage(request: Request, env: Env): Promise<Response> {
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
  const rows = (await env.MCP_DB.prepare(
    'SELECT r.id,r.client_id,r.owner,r.repo,r.title,r.body,r.status,r.expires_at,r.tool_id,r.arguments_digest,r.policy_version,r.client_auth_version,' +
    'c.auth_version AS current_auth_version,c.allowed_owners AS client_allowed_owners,c.allowed_tools AS client_allowed_tools ' +
    'FROM approval_requests r LEFT JOIN oauth_clients c ON r.client_id=c.client_id ORDER BY r.created_at DESC LIMIT 100',
  ).all()).results ?? [];
  const tableRows: string[] = [];
  for (const row of rows) {
    const view: ApprovalRowView = {
      id: String(row.id), clientId: String(row.client_id), owner: String(row.owner), repo: String(row.repo),
      title: String(row.title), status: String(row.status), expiresAt: Number(row.expires_at),
    };
    let binding: BindingView = { valid: false, reason: 'unknown_client' };
    if (row.current_auth_version !== null && row.current_auth_version !== undefined) {
      const digest = await approvalArgumentsDigest({ owner: view.owner, repo: view.repo, title: view.title, body: String(row.body) });
      binding = verifyApprovalBinding({
        toolId: String(row.tool_id), argumentsDigest: String(row.arguments_digest),
        policyVersion: Number(row.policy_version), clientAuthVersion: Number(row.client_auth_version),
        currentAuthVersion: Number(row.current_auth_version),
        clientAllowedOwners: JSON.parse(String(row.client_allowed_owners)),
        clientAllowedTools: JSON.parse(String(row.client_allowed_tools)),
        owner: view.owner,
      }, digest);
    }
    const state = approvalRowState(view, binding, nowSeconds);
    tableRows.push(`<tr><td><code>${escapeHtml(view.id.slice(0, 12))}…</code></td><td>${escapeHtml(view.clientId)}</td>` +
      `<td>${escapeHtml(view.owner)}/${escapeHtml(view.repo)}</td><td>${escapeHtml(view.title.slice(0, 120))}</td>` +
      `<td>${escapeHtml(state)}</td><td>${new Date(view.expiresAt * 1000).toISOString()}</td></tr>`);
  }
  const body = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Approvals · MCP Hub</title><style>body{font-family:system-ui,sans-serif;margin:0;background:Canvas;color:CanvasText}',
    'main{width:min(980px,94vw);margin:4vh auto}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid GrayText;padding:.45rem;text-align:left}</style>',
    '</head><body><main><h1>审批管理</h1><p><a href="/admin">返回管理后台</a></p><table><thead><tr>',
    '<th>ID</th><th>客户端</th><th>Owner/Repo</th><th>标题</th><th>状态</th><th>到期</th></tr></thead><tbody>',
    tableRows.join('') || '<tr><td colspan="6">暂无审批请求</td></tr>',
    '</tbody></table><p>只读视图：绑定在批准前重新校验；不显示任务正文或凭据。</p></main></body></html>',
  ].join('');
  return html(body, 200, { 'Cache-Control': 'no-store' });
}
