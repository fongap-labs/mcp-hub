import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {openDatabase} from './helpers/database.js';
import {issueAuthorizationTokens,rotateRefreshToken} from '../src/tokens.ts';
import {sha} from '../src/util.ts';
if(!globalThis.crypto)globalThis.crypto=webcrypto;

const clientId='mcp_'+'A'.repeat(43);
const resource='https://mcp.example';

async function seed(){
  const {db,sqlite}=openDatabase();
  const at=Math.floor(Date.now()/1000);
  const grantId='G'.repeat(43);
  const refreshToken='mcrt_'+'B'.repeat(43);
  sqlite.prepare(`INSERT INTO oauth_clients(client_id,client_name,redirect_uris,approved,allowed_owners,allow_write,created_at,grant_types,auth_version,allowed_resources,allowed_tools)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(clientId,'client','["http://127.0.0.1/cb"]',1,'["acme"]',1,at,'["authorization_code","refresh_token"]',1,'["default"]','["github:github_operation_status"]');
  sqlite.prepare('INSERT INTO oauth_grants(grant_id,client_id,resource,scope,auth_version,created_at,absolute_expires_at) VALUES(?,?,?,?,?,?,?)')
    .run(grantId,clientId,resource,'mcp:read',1,at,at+3600);
  sqlite.prepare('INSERT INTO oauth_refresh_tokens(token_hash,grant_id,client_id,issued_at,expires_at) VALUES(?,?,?,?,?)')
    .run(await sha(refreshToken),grantId,clientId,at,at+3600);
  return {db,sqlite,grantId,refreshToken};
}

function rotationRequest(refreshToken){
  return new URLSearchParams({grant_type:'refresh_token',refresh_token:refreshToken,client_id:clientId});
}

test('a replayed refresh token revokes its whole family',async()=>{
  const {db,sqlite,grantId,refreshToken}=await seed();
  const env={MCP_DB:db,MCP_OAUTH_TTL:'900'};
  const first=await rotateRefreshToken(env,rotationRequest(refreshToken));
  assert.equal(first.status,200);
  const replayed=await rotateRefreshToken(env,rotationRequest(refreshToken));
  assert.equal(replayed.status,400);
  const grant=sqlite.prepare('SELECT revoked_at FROM oauth_grants WHERE grant_id=?').get(grantId);
  assert.ok(grant.revoked_at!==null,'replay must revoke the family');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_access_tokens WHERE grant_id=?').get(grantId).n,0);
  sqlite.close();
});

test('concurrent refreshes never mint two usable token families',async()=>{
  const {db,sqlite,grantId,refreshToken}=await seed();
  const env={MCP_DB:db,MCP_OAUTH_TTL:'900'};
  const results=await Promise.all([
    rotateRefreshToken(env,rotationRequest(refreshToken)),
    rotateRefreshToken(env,rotationRequest(refreshToken)),
  ]);
  assert.ok(results.filter(response=>response.status===200).length<=1,'at most one refresh may win');
  const grant=sqlite.prepare('SELECT revoked_at FROM oauth_grants WHERE grant_id=?').get(grantId);
  assert.ok(grant.revoked_at!==null,'ambiguous concurrent use fails closed');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_access_tokens WHERE grant_id=?').get(grantId).n,0);
  sqlite.close();
});

test('a failed rotation batch revokes the family instead of leaving it half-rotated',async()=>{
  const {db,sqlite,grantId,refreshToken}=await seed();
  let batches=0;
  const flaky={prepare:db.prepare,batch:async statements=>{
    batches++;
    if(batches===1)throw new Error('simulated D1 failure');
    return db.batch(statements);
  }};
  const env={MCP_DB:flaky,MCP_OAUTH_TTL:'900'};
  await assert.rejects(()=>rotateRefreshToken(env,rotationRequest(refreshToken)),/simulated D1 failure/);
  const grant=sqlite.prepare('SELECT revoked_at FROM oauth_grants WHERE grant_id=?').get(grantId);
  assert.ok(grant.revoked_at!==null,'failed rotation must revoke the family');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_access_tokens WHERE grant_id=?').get(grantId).n,0);
  sqlite.close();
});

test('authorization code exchange is atomic',async()=>{
  const {db,sqlite}=await seed();
  const tables=['oauth_grants','oauth_refresh_tokens','oauth_access_tokens'];
  const counts=()=>tables.map(table=>sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  const before=counts();
  const failing={prepare:db.prepare,batch:async()=>{throw new Error('simulated D1 failure');}};
  const env={MCP_DB:failing,MCP_OAUTH_TTL:'900'};
  const authCode={client_id:clientId,resource,scope:'mcp:read'};
  const client={approved:1,allow_write:1,grant_types:'["authorization_code","refresh_token"]',auth_version:1};
  await assert.rejects(()=>issueAuthorizationTokens(env,authCode,client),/simulated D1 failure/);
  assert.deepEqual(counts(),before,'a failed exchange must not write partial token rows');
  sqlite.close();
});
