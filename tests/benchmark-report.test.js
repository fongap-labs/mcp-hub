import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkReportPage, submitBenchmarkReport, validateBenchmarkHtml } from '../src/control/benchmark-report.ts';
import { issueAdminSession } from '../src/admin.ts';
import { renderHtmlReport } from '../runtime/benchmark/reports/html.ts';

const run = {
  scenarioId: 'core.mean', scenarioVersion: '1.0.0', category: 'core', mode: 'direct', repeats: 2, status: 'Passed',
  results: [
    { repeat: 1, status: 'Passed', durationMs: 10, verdicts: [] },
    { repeat: 2, status: 'Passed', durationMs: 20, verdicts: [] },
  ],
  environment: 'node-v26.13.0 win32-x64', startedAt: 0, finishedAt: 30,
};
const goodHtml = renderHtmlReport({ results: [run] });
const runtimeKey = 'runtime-key-' + 'k'.repeat(32);

const request = (body, authorization) => new Request('https://mcp.example/control/benchmark/report', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
  body: JSON.stringify(body),
});

function fakeEnv({ row = null } = {}) {
  const statements = [];
  return {
    statements,
    env: {
      MCP_RUNTIME_KEY: runtimeKey,
      MCP_DB: {
        prepare(query) {
          return {
            bind(...args) {
              statements.push([query, args]);
              return { first: async () => row, run: async () => ({ success: true }) };
            },
          };
        },
      },
    },
  };
}

test('the generated HTML report passes the storage policy', () => {
  assert.equal(validateBenchmarkHtml(goodHtml), null);
  assert.equal(validateBenchmarkHtml('<script>alert(1)</script>'), 'invalid_html');
  assert.equal(validateBenchmarkHtml(goodHtml.replace('</h1>', '</h1><script>x</script>')), 'forbidden_element');
  assert.equal(validateBenchmarkHtml(goodHtml.replace('<h1>', '<h1 onclick="x">')), 'forbidden_event_handler');
  assert.equal(validateBenchmarkHtml(goodHtml.replace('MCP Hub Benchmark', 'MCP Hub Benchmark https://tracker.example')), null,
    'Plain text URLs are not links and carry no request');
  assert.equal(validateBenchmarkHtml(goodHtml.replace('</h1>', '</h1><a href="https://tracker.example">x</a>')), 'external_reference');
  assert.equal(validateBenchmarkHtml(goodHtml.replace('</h1>', '</h1><a href="javascript:alert(1)">x</a>')), 'forbidden_scheme');
  assert.equal(validateBenchmarkHtml('x'.repeat(600000)), 'report_too_large');
  assert.equal(validateBenchmarkHtml(42), 'invalid_html');
});

test('the control endpoint authenticates with the Hub runtime key', async () => {
  const { env, statements } = fakeEnv();
  assert.equal((await submitBenchmarkReport(request({ environment: 'x', html: goodHtml }), env)).status, 401);
  assert.equal((await submitBenchmarkReport(request({ environment: 'x', html: goodHtml }, 'Bearer wrong'), env)).status, 401);
  const accepted = await submitBenchmarkReport(request({ environment: 'node-v26.13.0 win32-x64', html: goodHtml }, 'Bearer ' + runtimeKey), env);
  assert.equal(accepted.status, 200);
  assert.equal(statements.length, 1);
  assert.match(statements[0][0], /INSERT INTO benchmark_reports/);
  assert.equal(statements[0][1][0], 'latest');
  const rejected = await submitBenchmarkReport(request({ environment: 'x', html: '<script>x</script>' }, 'Bearer ' + runtimeKey), env);
  assert.equal(rejected.status, 400);
  const unavailable = await submitBenchmarkReport(request({ environment: 'x', html: goodHtml }), { MCP_DB: env.MCP_DB });
  assert.equal(unavailable.status, 503);
});

test('the admin page serves the stored report under a script-free CSP', async () => {
  const { env } = fakeEnv({ row: { html: goodHtml, environment: 'node-v26.13.0 win32-x64', created_at: 1 } });
  env.MCP_COOKIE_KEY = 'k'.repeat(48);
  env.MCP_PUBLIC_URL = 'http://127.0.0.1:8787';
  env.MCP_LOCAL_IDENTITY = 'enabled';
  const cookie = (await issueAdminSession(env, 'local:admin')).cookie.split(';')[0];
  const authorized = new Request('http://127.0.0.1:8787/admin/benchmark', { headers: { Cookie: cookie } });
  const response = await benchmarkReportPage(authorized, env);
  assert.ok(response.headers.get('Content-Security-Policy').includes("default-src 'none'"));
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(await response.text(), goodHtml);
  const unauthorized = await benchmarkReportPage(new Request('https://mcp.example/admin/benchmark'), env);
  assert.equal(unauthorized.status, 401, 'The report requires an admin session');
  const emptyEnv = fakeEnv().env;
  emptyEnv.MCP_COOKIE_KEY = env.MCP_COOKIE_KEY;
  emptyEnv.MCP_PUBLIC_URL = env.MCP_PUBLIC_URL;
  emptyEnv.MCP_LOCAL_IDENTITY = env.MCP_LOCAL_IDENTITY;
  const empty = await benchmarkReportPage(authorized, emptyEnv);
  assert.equal(empty.status, 404);
  const notGet = await benchmarkReportPage(new Request('https://mcp.example/admin/benchmark', { method: 'POST' }), env);
  assert.equal(notGet.status, 405);
});
