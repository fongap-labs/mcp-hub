import type { Env } from './types.ts';
import { escapeHtml, html } from './util.ts';
import { getSession } from './admin.ts';
import { runtimeCryptoReady } from './crypto.ts';
import { MCP_MODULES } from './gateway/registry.ts';
import { listRunners } from './control/runner-registry.ts';

/**
 * Read-only diagnostics for operators. It reports booleans and counts only:
 * never secrets, tokens, ciphertext or upstream error text.
 */

const CATALOG_AUTH = {
  clientId: 'tool-catalog', scopes: ['mcp:read', 'mcp:write'], allowedOwners: [],
  allowedResources: [], allowedTools: [], authVersion: 0,
};

function row(name: string, value: unknown): string {
  return `<tr><th>${escapeHtml(name)}</th><td>${escapeHtml(String(value))}</td></tr>`;
}

export async function diagnosticsPage(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { 'Content-Type': 'application/json', Allow: 'GET' },
    });
  }
  // Access protects the path; the local TOTP session protects the data.
  if (!(await getSession(request, env))) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }
  let database = 'unavailable';
  try {
    const probe = await env.MCP_DB.prepare('SELECT 1 AS ok').first();
    database = probe?.ok === 1 ? 'ok' : 'unexpected';
  } catch { database = 'unavailable'; }
  const cryptoReady = await runtimeCryptoReady(env);
  let runners: Array<{ availability?: string }> = [];
  try { runners = await listRunners(env); } catch { runners = []; }
  const modules = MCP_MODULES.map(module => {
    let toolCount = 0;
    try { toolCount = module.listTools(env, CATALOG_AUTH).length; } catch { toolCount = -1; }
    return `${module.id} (${module.endpoints.length} endpoints, ${toolCount === -1 ? 'tools unavailable' : toolCount + ' tools'})`;
  });
  const body = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Diagnostics · MCP Hub</title><style>',
    'body{font-family:system-ui,sans-serif;margin:0;background:Canvas;color:CanvasText}main{width:min(760px,92vw);margin:4vh auto}',
    'table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid GrayText;padding:.5rem;text-align:left}',
    'th{width:40%}</style></head><body><main>',
    '<h1>MCP Hub 诊断</h1><p><a href="/admin">返回管理后台</a></p><table><tbody>',
    row('database', database),
    row('key material', cryptoReady ? 'ready' : 'unavailable'),
    row('dispatch queue', env.MCP_DISPATCH_QUEUE ? 'configured' : 'absent'),
    row('runtime control', env.MCP_RUNTIME_KEY ? 'configured' : 'absent'),
    row('write mode', env.GMC_WRITE_MODE ?? 'disabled'),
    row('content mode', env.GMC_CONTENT_MODE ?? 'disabled'),
    row('build', env.MCP_BUILD_SHA ?? 'unknown'),
    row('runners', runners.length + ' (' + runners.filter(runner => runner.availability === 'available').length + ' available)'),
    row('modules', modules.join('; ')),
    '</tbody></table>',
    '<p>只读诊断：不显示密钥、令牌、密文或上游错误正文。</p>',
    '</main></body></html>',
  ].join('');
  return html(body, 200, { 'Cache-Control': 'no-store' });
}
