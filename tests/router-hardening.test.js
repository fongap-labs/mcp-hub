import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {processMcp} from '../src/gateway/router.ts';
import {redact} from '../src/gateway/redaction.ts';
if(!globalThis.crypto)globalThis.crypto=webcrypto;

const origin='https://mcp.example';
const toolSchema={
  type:'object',
  properties:{
    name:{type:'string',minLength:2,maxLength:5},
    count:{type:'integer',minimum:1,maximum:3},
    mode:{type:'string',enum:['a','b']},
    tags:{type:'array',items:{type:'string'},maxItems:2},
  },
  required:['name'],
  additionalProperties:false,
};
const calls=[];
const module={
  id:'demo',description:'demo module',instructions:'demo instructions',
  endpoints:[{id:'default',path:'/',resourcePath:'',metadataPath:'/.well-known/oauth-protected-resource',name:'demo',title:'Demo'}],
  listTools:()=>[{name:'echo',description:'echo',inputSchema:toolSchema},{name:'huge',description:'huge',inputSchema:{type:'object',properties:{},additionalProperties:false}}],
  callTool:async (name,args)=>{
    calls.push({name,args});
    if(name==='huge')return {data:'x'.repeat(70000)};
    return {ok:true};
  },
};
const server={...module.endpoints[0],module};
const auth={clientId:'mcp_test',scopes:['mcp:read'],allowedOwners:[],allowedResources:['default'],allowedTools:['demo:echo','demo:huge'],authVersion:0};
const env={};

function rpcRequest(method,params,headers={}){
  return new Request(origin+'/',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
}

test('tool arguments are validated against the declared schema before execution',async()=>{
  const invalid=[
    {},
    {name:'x'},
    {name:'toolong'},
    {name:'ok',count:5},
    {name:'ok',count:1.5},
    {name:'ok',mode:'z'},
    {name:'ok',tags:['a','b','c']},
    {name:'ok',tags:[1]},
    {name:'ok',unexpected:true},
  ];
  for(const args of invalid){
    const response=await processMcp(rpcRequest('tools/call',{name:'echo',arguments:args}),env,auth,server);
    const body=await response.json();
    assert.equal(body.error?.code,-32602,JSON.stringify(args));
  }
  assert.equal(calls.length,0,'Invalid arguments must never reach the tool');
  const valid=await processMcp(rpcRequest('tools/call',{name:'echo',arguments:{name:'ok',count:2,mode:'a',tags:['x']}}),env,auth,server);
  assert.equal(valid.status,200);
  assert.equal(calls.length,1);
});

test('oversized requests are rejected without buffering the whole body',async()=>{
  const totalChunks=64, chunkSize=2048;
  let produced=0;
  const body=new ReadableStream({
    pull(controller){
      if(produced>=totalChunks){controller.close();return;}
      produced++;
      controller.enqueue(new TextEncoder().encode('x'.repeat(chunkSize)));
    },
  });
  const request=new Request(origin+'/',{method:'POST',headers:{'Content-Type':'application/json'},body,duplex:'half'});
  const response=await processMcp(request,env,auth,server);
  assert.equal(response.status,413);
  assert.ok(produced<totalChunks,`stream must be cancelled early, pulled ${produced}/${totalChunks}`);
});

test('declared oversized Content-Length is rejected before reading',async()=>{
  let pulls=0;
  const body=new ReadableStream({pull(controller){pulls++;controller.enqueue(new TextEncoder().encode('{}'));}},{highWaterMark:0});
  const request=new Request(origin+'/',{method:'POST',headers:{'Content-Type':'application/json','Content-Length':'999999'},body,duplex:'half'});
  const response=await processMcp(request,env,auth,server);
  assert.equal(response.status,413);
  assert.equal(pulls,0);
});

test('oversized tool results are rejected with a bounded MCP error',async()=>{
  const response=await processMcp(rpcRequest('tools/call',{name:'huge',arguments:{}}),env,auth,server);
  assert.equal(response.status,413);
  const body=await response.json();
  assert.equal(body.error.code,-32003);
  assert.equal(body.error.message,'Response too large');
});

test('protocol versions are negotiated honestly',async()=>{
  const modern=await processMcp(rpcRequest('initialize',{protocolVersion:'2026-07-28',capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server);
  assert.equal((await modern.json()).result.protocolVersion,'2025-11-25','Unimplemented modern revision must not be echoed');
  const legacy=await processMcp(rpcRequest('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server);
  assert.equal((await legacy.json()).result.protocolVersion,'2025-06-18');
  const missing=await processMcp(rpcRequest('initialize',{capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server);
  assert.equal((await missing.json()).result.protocolVersion,'2025-11-25');

  const modernMeta=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28'}}),env,auth,server);
  assert.equal(modernMeta.status,400);
  const versionError=await modernMeta.json();
  assert.equal(versionError.error.code,-32022);
  assert.deepEqual(versionError.error.data,{supported:['2025-11-25','2025-06-18','2025-03-26'],requested:'2026-07-28'});

  const badHeader=await processMcp(rpcRequest('tools/list',{}, {'MCP-Protocol-Version':'2026-07-28'}),env,auth,server);
  assert.equal(badHeader.status,400);
  assert.equal((await badHeader.json()).error.code,-32022);

  const mismatch=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2025-11-25'}},{'MCP-Protocol-Version':'2025-06-18'}),env,auth,server);
  assert.equal(mismatch.status,400);
  assert.equal((await mismatch.json()).error.code,-32020);

  const matching=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2025-11-25'}},{'MCP-Protocol-Version':'2025-11-25'}),env,auth,server);
  assert.equal(matching.status,200);
});

test('redaction covers common credential shapes and tool output',async()=>{
  const pemFixture='-----BEGIN '+'PRIVATE KEY-----\nMIIEsecret\n-----END '+'PRIVATE KEY-----';
  const secrets=[
    'ghp_'+'a'.repeat(30),
    'github_pat_'+'b'.repeat(24),
    'AKIA'+'C'.repeat(16),
    'xoxb-'+'1'.repeat(12),
    'sk-'+'d'.repeat(24),
    'eyJ'+'e'.repeat(12)+'.'+'f'.repeat(12)+'.'+'g'.repeat(12),
    pemFixture,
  ];
  for(const secret of secrets){
    const output=redact('prefix '+secret+' suffix');
    assert.ok(!output.includes(secret),`unredacted: ${secret.slice(0,12)}`);
  }
});
