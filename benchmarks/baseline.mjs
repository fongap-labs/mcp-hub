/* Reproducible S00 baseline measurements. Uses only in-memory SQLite and
   synthetic data: never production credentials or upstream services. */
import { performance } from 'node:perf_hooks';
import { openDatabase } from '../tests/helpers/database.js';
import { validateMcpToken } from '../src/oauth.ts';
import { processMcp } from '../src/gateway/router.ts';
import { maintainDispatches } from '../src/control/dispatch.ts';
import { MCP_SERVERS, resourceForServer } from '../src/gateway/registry.ts';
import { sha } from '../src/util.ts';

const iterations = 200;
const origin = 'https://mcp.example';
const server = MCP_SERVERS[0];

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function countingDb(db) {
  let count = 0;
  return {
    prepare(sql) { count++; return db.prepare(sql); },
    batch(statements) { count++; return db.batch(statements); },
    take() { const value = count; count = 0; return value; },
  };
}

async function time(fn) {
  const start = performance.now();
  const value = await fn();
  return { ms: performance.now() - start, value };
}

const { db: baseDb, sqlite } = openDatabase();
const db = countingDb(baseDb);
const env = { MCP_DB: db, MCP_PUBLIC_URL: origin, MCP_OAUTH_TTL: '900', GMC_WRITE_MODE: 'disabled', GMC_CONTENT_MODE: 'disabled' };
const token = 'T'.repeat(43);
const clientId = 'mcp_' + 'C'.repeat(43);
const at = Math.floor(Date.now() / 1000);
const toolPolicy = JSON.stringify(['github:github_available_owners', 'github:github_get_repository']);
sqlite.prepare(`INSERT INTO oauth_clients(client_id,client_name,redirect_uris,approved,allowed_owners,allow_write,created_at,grant_types,auth_version,allowed_resources,allowed_tools)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(clientId, 'bench', '["http://127.0.0.1/cb"]', 1, '["acme"]', 0, at, '["authorization_code"]', 0, '["default"]', toolPolicy);
sqlite.prepare('INSERT INTO oauth_access_tokens(token_hash,client_id,resource,scope,expires_at,grant_id,auth_version) VALUES(?,?,?,?,?,?,?)')
  .run(await sha(token), clientId, resourceForServer(env, server), 'mcp:read', at + 3600, null, 0);

const authRequest = new Request(origin + '/', { headers: { Authorization: 'Bearer ' + token } });
const validateTimes = [];
let validateQueries = 0;
for (let i = 0; i < iterations; i++) {
  db.take();
  const result = await time(() => validateMcpToken(authRequest, env, server));
  if (!result.value) throw new Error('benchmark token must validate');
  validateTimes.push(result.ms);
  validateQueries = db.take();
}

const auth = await validateMcpToken(authRequest, env, server);
const listTimes = [];
for (let i = 0; i < iterations; i++) {
  const request = new Request(origin + '/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/list' }) });
  listTimes.push((await time(() => processMcp(request, env, auth, server))).ms);
}
const callTimes = [];
for (let i = 0; i < iterations; i++) {
  const request = new Request(origin + '/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'github_available_owners', arguments: {} } }) });
  callTimes.push((await time(() => processMcp(request, env, auth, server))).ms);
}

db.take();
const maintenance = await time(() => maintainDispatches(env));
const maintenanceStatements = db.take();

const report = {
  environment: { node: process.version, iterations, measuredAt: new Date().toISOString() },
  oauthValidation: {
    queriesPerValidation: validateQueries,
    p50Ms: +percentile(validateTimes, 50).toFixed(3),
    p95Ms: +percentile(validateTimes, 95).toFixed(3),
    p99Ms: +percentile(validateTimes, 99).toFixed(3),
  },
  toolsList: { p50Ms: +percentile(listTimes, 50).toFixed(3), p95Ms: +percentile(listTimes, 95).toFixed(3), p99Ms: +percentile(listTimes, 99).toFixed(3) },
  toolsCall: { p50Ms: +percentile(callTimes, 50).toFixed(3), p95Ms: +percentile(callTimes, 95).toFixed(3), p99Ms: +percentile(callTimes, 99).toFixed(3) },
  runnerIdleTick: { statements: maintenanceStatements, ms: +maintenance.ms.toFixed(3) },
};
console.log(JSON.stringify(report, null, 2));
sqlite.close();
