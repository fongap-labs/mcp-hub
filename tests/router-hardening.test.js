import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {processMcp} from '../src/gateway/router.ts';
import {redact} from '../src/gateway/redaction.ts';
import {PublicError} from '../src/github.ts';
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
  listTools:()=>[
    {name:'echo',description:'echo',inputSchema:toolSchema},
    {name:'huge',description:'huge',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    {name:'structured',description:'structured',inputSchema:{type:'object',properties:{},additionalProperties:false},outputSchema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false}},
    {name:'bad-output',description:'bad output',inputSchema:{type:'object',properties:{},additionalProperties:false},outputSchema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']}},
    {name:'signal',description:'signal',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    {name:'progress',description:'progress',inputSchema:{type:'object',properties:{},additionalProperties:false}},
    {name:'slow',description:'slow',timeoutMs:25,inputSchema:{type:'object',properties:{},additionalProperties:false}},
  ],
  callTool:async (name,args,_env,_auth,runtime)=>{
    calls.push({name,args});
    if(name==='huge')return {data:'x'.repeat(70000)};
    if(name==='structured')return {ok:true};
    if(name==='bad-output')return {ok:'yes'};
    if(name==='signal')return {isSignal:runtime?.signal instanceof AbortSignal};
    if(name==='progress'){
      runtime?.reportProgress?.(1,3,'one');
      runtime?.reportProgress?.(2,3,'two');
      runtime?.reportProgress?.(3,3);
      return {done:true};
    }
    if(name==='slow')return await new Promise((_,reject)=>{
      runtime?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
    });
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
  const modernInit=await processMcp(rpcRequest('initialize',{protocolVersion:'2026-07-28',capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server);
  assert.equal(modernInit.status,200);
  assert.equal((await modernInit.json()).result.protocolVersion,'2025-11-25','Legacy initialize must not echo a modern revision');
  const legacy=await processMcp(rpcRequest('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server);
  assert.equal((await legacy.json()).result.protocolVersion,'2025-06-18');
  const missing=await processMcp(rpcRequest('initialize',{capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server);
  assert.equal((await missing.json()).result.protocolVersion,'2025-11-25');

  const meta={ 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientCapabilities':{} };
  const modernHeaders={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'};

  // Modern requests must mirror the body version in the header.
  const noHeaders=await processMcp(rpcRequest('tools/list',{_meta:meta}),env,auth,server);
  assert.equal(noHeaders.status,400);
  assert.equal((await noHeaders.json()).error.code,-32020,'Missing MCP-Protocol-Version is a header mismatch');
  const headerOnly=await processMcp(rpcRequest('tools/list',{}, {'MCP-Protocol-Version':'2026-07-28'}),env,auth,server);
  assert.equal(headerOnly.status,400);
  assert.equal((await headerOnly.json()).error.code,-32020,'Missing _meta version is a header mismatch');

  const unknown=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'1900-01-01'}}),env,auth,server);
  assert.equal(unknown.status,400);
  const versionError=await unknown.json();
  assert.equal(versionError.error.code,-32022);
  assert.deepEqual(versionError.error.data,{supported:['2026-07-28','2025-11-25','2025-06-18','2025-03-26'],requested:'1900-01-01'});

  const mismatch=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2025-11-25'}},{'MCP-Protocol-Version':'2025-06-18'}),env,auth,server);
  assert.equal(mismatch.status,400);
  assert.equal((await mismatch.json()).error.code,-32020);

  const matching=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2025-11-25'}},{'MCP-Protocol-Version':'2025-11-25'}),env,auth,server);
  assert.equal(matching.status,200);

  // Modern requests are stateless: no initialize, per-request metadata.
  const matchingModern=await processMcp(rpcRequest('tools/list',{_meta:meta},modernHeaders),env,auth,server);
  assert.equal(matchingModern.status,200);
  const modernList=await matchingModern.json();
  assert.equal(modernList.result.resultType,'complete');
  assert.equal(modernList.result.ttlMs,300000);
  assert.equal(modernList.result.cacheScope,'private');
  assert.ok(modernList.result._meta['io.modelcontextprotocol/serverInfo'].name);
  const modernInitialize=await processMcp(rpcRequest('initialize',{_meta:meta}, {'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'initialize'}),env,auth,server);
  assert.equal(modernInitialize.status,404,'initialize does not exist in the stateless revision');
  assert.equal((await modernInitialize.json()).error.code,-32601);
});

test('modern requests validate headers, capabilities and discovery',async()=>{
  const meta={ 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientCapabilities':{} };
  const headers={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'};

  const missingCaps=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28'}},headers),env,auth,server);
  assert.equal(missingCaps.status,400);
  assert.equal((await missingCaps.json()).error.code,-32602,'clientCapabilities is required in _meta');
  const malformedCaps=await processMcp(rpcRequest('tools/list',{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{sampling:'yes'}}},headers),env,auth,server);
  assert.equal(malformedCaps.status,400);
  assert.equal((await malformedCaps.json()).error.code,-32602,'Malformed client capabilities are Invalid params');

  const methodMismatch=await processMcp(rpcRequest('tools/list',{_meta:meta},{...headers,'Mcp-Method':'tools/call'}),env,auth,server);
  assert.equal(methodMismatch.status,400);
  assert.equal((await methodMismatch.json()).error.code,-32020);

  const callHeaders={...headers,'Mcp-Method':'tools/call','Mcp-Name':'huge'};
  const nameMismatch=await processMcp(rpcRequest('tools/call',{name:'echo',arguments:{name:'ok'},_meta:meta},callHeaders),env,auth,server);
  assert.equal(nameMismatch.status,400);
  assert.equal((await nameMismatch.json()).error.code,-32020,'Mcp-Name must match the body');

  const missingName=await processMcp(rpcRequest('tools/call',{name:'echo',arguments:{name:'ok'},_meta:meta},{...headers,'Mcp-Method':'tools/call'}),env,auth,server);
  assert.equal(missingName.status,400);
  assert.equal((await missingName.json()).error.code,-32020,'Mcp-Name is required for tools/call');

  const call=await processMcp(rpcRequest('tools/call',{name:'echo',arguments:{name:'ok'},_meta:meta},{...headers,'Mcp-Method':'tools/call','Mcp-Name':'echo'}),env,auth,server);
  assert.equal(call.status,200);
  const callBody=await call.json();
  assert.equal(callBody.result.resultType,'complete');
  assert.equal(callBody.result.isError,undefined);

  const encodedName=await processMcp(rpcRequest('tools/call',{name:'echo',arguments:{name:'ok'},_meta:meta},{...headers,'Mcp-Method':'tools/call','Mcp-Name':'=?base64?'+Buffer.from('echo').toString('base64')+'?='}),env,auth,server);
  assert.equal(encodedName.status,200,'Base64 sentinel header values are decoded before comparison');

  const discover=await processMcp(rpcRequest('server/discover',{_meta:meta},{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'server/discover'}),env,auth,server);
  assert.equal(discover.status,200);
  const discoverBody=await discover.json();
  assert.deepEqual(discoverBody.result.supportedVersions,['2026-07-28','2025-11-25','2025-06-18','2025-03-26']);
  assert.equal(discoverBody.result.resultType,'complete');
  assert.equal(discoverBody.result.cacheScope,'public');
  assert.ok(discoverBody.result._meta['io.modelcontextprotocol/serverInfo']);

  const unknownMethod=await processMcp(rpcRequest('resources/list',{_meta:meta},{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'resources/list'}),env,auth,server);
  assert.equal(unknownMethod.status,404,'Unknown methods are a transport-level 404 in the modern revision');
  assert.equal((await unknownMethod.json()).error.code,-32601);
});

test('tools/list paginates with opaque cursors',async()=>{
  const many=Array.from({length:51},(_,index)=>({name:'tool'+index,description:'many',inputSchema:{type:'object',properties:{}}}));
  const manyModule={id:'many',description:'many module',instructions:'many instructions',
    endpoints:[{id:'many',path:'/many',resourcePath:'/many',metadataPath:'/.well-known/oauth-protected-resource/many',name:'many',title:'Many'}],
    listTools:()=>many,callTool:async()=>({})};
  const manyServer={...manyModule.endpoints[0],module:manyModule};
  const manyAuth={...auth,allowedResources:['many'],allowedTools:many.map(tool=>'many:'+tool.name)};
  const first=await processMcp(rpcRequest('tools/list',{}),{},manyAuth,manyServer);
  const firstBody=await first.json();
  assert.equal(firstBody.result.tools.length,50);
  assert.equal(typeof firstBody.result.nextCursor,'string');
  const second=await processMcp(rpcRequest('tools/list',{cursor:firstBody.result.nextCursor}),{},manyAuth,manyServer);
  const secondBody=await second.json();
  assert.equal(secondBody.result.tools.length,3, 'One module tool plus the two hub meta-tools');
  assert.equal(secondBody.result.nextCursor,undefined);
  const invalid=await processMcp(rpcRequest('tools/list',{cursor:'not-a-cursor'}),{},manyAuth,manyServer);
  assert.equal((await invalid.json()).error.code,-32602,'Invalid cursors are Invalid params');
});

test('subscriptions/listen opens an SSE stream with an acknowledged filter',async()=>{
  const controller=new AbortController();
  const meta={ 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientCapabilities':{} };
  const request=new Request(origin+'/',{method:'POST',signal:controller.signal,
    headers:{'Content-Type':'application/json','MCP-Protocol-Version':'2026-07-28','Mcp-Method':'subscriptions/listen'},
    body:JSON.stringify({jsonrpc:'2.0',id:7,method:'subscriptions/listen',params:{notifications:{toolsListChanged:true},_meta:meta}})});
  const response=await processMcp(request,env,auth,server);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Content-Type'),'text/event-stream');
  const reader=response.body.getReader();
  const first=await reader.read();
  const text=new TextDecoder().decode(first.value);
  assert.ok(text.startsWith('data: '));
  const message=JSON.parse(text.slice(6));
  assert.equal(message.method,'notifications/subscriptions/acknowledged');
  assert.equal(message.params._meta['io.modelcontextprotocol/subscriptionId'],7);
  assert.deepEqual(message.params.notifications,{},'Unsupported notification types are acknowledged as omitted');
  controller.abort();
  const end=await reader.read();
  assert.equal(end.done,true,'Client disconnect ends the stream');
  const invalid=await processMcp(rpcRequest('subscriptions/listen',{notifications:'nope',_meta:meta},{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'subscriptions/listen'}),env,auth,server);
  assert.equal((await invalid.json()).error.code,-32602);
});

test('modern tool results expose validated structured content',async()=>{
  const meta={ 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientCapabilities':{} };
  const headers={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call'};
  const structuredAuth={...auth,allowedTools:['demo:structured','demo:bad-output','demo:signal']};
  const ok=await processMcp(rpcRequest('tools/call',{name:'structured',arguments:{},_meta:meta},{...headers,'Mcp-Name':'structured'}),env,structuredAuth,server);
  assert.equal(ok.status,200);
  const okBody=await ok.json();
  assert.equal(okBody.result.resultType,'complete');
  assert.deepEqual(okBody.result.structuredContent,{ok:true});
  const bad=await processMcp(rpcRequest('tools/call',{name:'bad-output',arguments:{},_meta:meta},{...headers,'Mcp-Name':'bad-output'}),env,structuredAuth,server);
  assert.equal(bad.status,200);
  assert.equal((await bad.json()).error.code,-32603,'Output violating the declared schema is a server error');
  const legacy=await processMcp(rpcRequest('tools/call',{name:'structured',arguments:{}}),env,structuredAuth,server);
  assert.equal((await legacy.json()).result.structuredContent,undefined,'Legacy results never gain modern fields');
  const signal=await processMcp(rpcRequest('tools/call',{name:'signal',arguments:{},_meta:meta},{...headers,'Mcp-Name':'signal'}),env,structuredAuth,server);
  const signalText=(await signal.json()).result.content[0].text;
  assert.ok(signalText.includes('"isSignal":true'),'The request signal reaches the connector: '+signalText);
});

test('streamable HTTP validates Origin and rejects cross-site callers',async()=>{
  const secureEnv={MCP_PUBLIC_URL:origin};
  const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'});
  const allowed=await processMcp(new Request(origin+'/',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body}),secureEnv,auth,server);
  assert.equal(allowed.status,200);
  const denied=await processMcp(new Request(origin+'/',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.example'},body}),secureEnv,auth,server);
  assert.equal(denied.status,403);
  const noOrigin=await processMcp(new Request(origin+'/',{method:'POST',headers:{'Content-Type':'application/json'},body}),secureEnv,auth,server);
  assert.equal(noOrigin.status,200,'Non-browser clients without Origin remain allowed');
});

test('progress tokens turn the response into an SSE stream',async()=>{
  const meta={ 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientCapabilities':{}, progressToken:'p-1' };
  const headers={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call','Mcp-Name':'progress'};
  const progressAuth={...auth,allowedTools:['demo:progress']};
  const response=await processMcp(rpcRequest('tools/call',{name:'progress',arguments:{},_meta:meta},headers),env,progressAuth,server);
  assert.equal(response.headers.get('Content-Type'),'text/event-stream');
  let buffer='';
  const events=[];
  for await (const chunk of response.body) {
    buffer+=new TextDecoder().decode(chunk);
    let index;
    while((index=buffer.indexOf('\n\n'))>=0){
      const part=buffer.slice(0,index);
      buffer=buffer.slice(index+2);
      if(part.startsWith('data: '))events.push(JSON.parse(part.slice(6)));
    }
  }
  const notifications=events.filter(event=>event.method==='notifications/progress');
  assert.deepEqual(notifications.map(event=>event.params.progress),[1,2,3]);
  assert.equal(notifications[0].params.progressToken,'p-1');
  assert.equal(notifications[0].params.total,3);
  assert.equal(notifications[0].params.message,'one');
  const final=events.find(event=>event.id===1);
  assert.equal(final.result.content[0].text,'{"done":true}');
  const invalid=await processMcp(rpcRequest('tools/call',{name:'progress',arguments:{},_meta:{...meta,progressToken:{}}},headers),env,progressAuth,server);
  assert.equal((await invalid.json()).error.code,-32602,'Invalid progress tokens are Invalid params');
  const legacy=await processMcp(rpcRequest('tools/call',{name:'progress',arguments:{}}),env,progressAuth,server);
  assert.ok(legacy.headers.get('Content-Type').startsWith('application/json'),'Legacy requests keep single JSON responses');
});

test('tool calls are bounded by their declared timeout',async()=>{
  const slowAuth={...auth,allowedTools:['demo:slow']};
  const started=Date.now();
  const response=await processMcp(rpcRequest('tools/call',{name:'slow',arguments:{}}),env,slowAuth,server);
  const elapsed=Date.now()-started;
  const body=await response.json();
  assert.equal(body.result.isError,true);
  assert.match(body.result.content[0].text,/timed out/);
  assert.ok(elapsed<2000,`timeout must fire promptly, took ${elapsed}ms`);
});

test('resources and prompts are served only when declared',async()=>{
  const richModule={
    id:'rich',description:'rich module',instructions:'rich instructions',
    endpoints:[{id:'rich',path:'/rich',resourcePath:'/rich',metadataPath:'/.well-known/oauth-protected-resource/rich',name:'rich',title:'Rich'}],
    listTools:()=>[],callTool:async()=>({}),
    listResources:()=>[{uri:'note://demo',name:'demo note',mimeType:'text/plain'}],
    listResourceTemplates:()=>[{uriTemplate:'note://{id}',name:'note'}],
    readResource:async uri=>{
      if(uri!=='note://demo')throw new PublicError('Resource not found');
      return {contents:[{uri,mimeType:'text/plain',text:'hello'}]};
    },
    listPrompts:()=>[{name:'greet',description:'greeting',arguments:[{name:'who',required:true}]}],
    getPrompt:async(name,args)=>{
      if(name!=='greet')throw new PublicError('Prompt not found');
      return {description:'greeting',messages:[{role:'user',content:{type:'text',text:'Hello '+args.who}}]};
    },
  };
  const richServer={...richModule.endpoints[0],module:richModule};
  const richAuth={...auth,allowedResources:['rich'],allowedTools:[]};
  const meta={ 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientCapabilities':{} };
  const headers={'MCP-Protocol-Version':'2026-07-28'};

  const discover=await processMcp(rpcRequest('server/discover',{_meta:meta},{...headers,'Mcp-Method':'server/discover'}),env,richAuth,richServer);
  const capabilities=(await discover.json()).result.capabilities;
  assert.ok(capabilities.resources,'Declared resources are advertised');
  assert.ok(capabilities.prompts,'Declared prompts are advertised');

  const list=await processMcp(rpcRequest('resources/list',{_meta:meta},{...headers,'Mcp-Method':'resources/list'}),env,richAuth,richServer);
  const listBody=await list.json();
  assert.equal(listBody.result.resultType,'complete');
  assert.equal(listBody.result.resources[0].uri,'note://demo');
  assert.equal(listBody.result.cacheScope,'private');

  const templates=await processMcp(rpcRequest('resources/templates/list',{_meta:meta},{...headers,'Mcp-Method':'resources/templates/list'}),env,richAuth,richServer);
  assert.equal((await templates.json()).result.resourceTemplates[0].uriTemplate,'note://{id}');

  const read=await processMcp(rpcRequest('resources/read',{uri:'note://demo',_meta:meta},{...headers,'Mcp-Method':'resources/read','Mcp-Name':'note://demo'}),env,richAuth,richServer);
  assert.equal((await read.json()).result.contents[0].text,'hello');

  const readNoName=await processMcp(rpcRequest('resources/read',{uri:'note://demo',_meta:meta},{...headers,'Mcp-Method':'resources/read'}),env,richAuth,richServer);
  assert.equal((await readNoName.json()).error.code,-32020);
  const readMissing=await processMcp(rpcRequest('resources/read',{uri:'note://missing',_meta:meta},{...headers,'Mcp-Method':'resources/read','Mcp-Name':'note://missing'}),env,richAuth,richServer);
  assert.equal((await readMissing.json()).error.code,-32602,'Unknown resources are Invalid params');

  const prompts=await processMcp(rpcRequest('prompts/list',{_meta:meta},{...headers,'Mcp-Method':'prompts/list'}),env,richAuth,richServer);
  assert.equal((await prompts.json()).result.prompts[0].name,'greet');
  const prompt=await processMcp(rpcRequest('prompts/get',{name:'greet',arguments:{who:'World'},_meta:meta},{...headers,'Mcp-Method':'prompts/get','Mcp-Name':'greet'}),env,richAuth,richServer);
  const promptBody=await prompt.json();
  assert.equal(promptBody.result.messages[0].content.text,'Hello World');
  const badArgs=await processMcp(rpcRequest('prompts/get',{name:'greet',arguments:{who:42},_meta:meta},{...headers,'Mcp-Method':'prompts/get','Mcp-Name':'greet'}),env,richAuth,richServer);
  assert.equal((await badArgs.json()).error.code,-32602);

  // Undeclared primitives stay absent: no capability and no magic empty list.
  const missing=await processMcp(rpcRequest('resources/list',{_meta:meta},{...headers,'Mcp-Method':'resources/list'}),env,auth,server);
  assert.equal(missing.status,404);
  assert.equal((await missing.json()).error.code,-32601);
  const legacyCapabilities=(await (await processMcp(rpcRequest('initialize',{capabilities:{},clientInfo:{name:'c',version:'1'}}),env,auth,server)).json()).result.capabilities;
  assert.deepEqual(Object.keys(legacyCapabilities),['tools']);
});

test('hub meta-tools discover and invoke authorized tools',async()=>{
  const hubAuth={...auth,allowedTools:['demo:echo']};
  const listBody=await (await processMcp(rpcRequest('tools/list',{}),env,hubAuth,server)).json();
  const names=listBody.result.tools.map(tool=>tool.name);
  assert.ok(names.includes('hub_search_tools'));
  assert.ok(names.includes('hub_call_tool'));
  assert.ok(names.includes('echo'));
  assert.ok(!names.includes('huge'),'Unauthorized module tools stay hidden');

  const searchBody=await (await processMcp(rpcRequest('tools/call',{name:'hub_search_tools',arguments:{query:'echo'}}),env,hubAuth,server)).json();
  const found=JSON.parse(searchBody.result.content[0].text);
  assert.deepEqual(found.tools.map(tool=>tool.name),['echo']);

  const before=calls.length;
  const invokedBody=await (await processMcp(rpcRequest('tools/call',{name:'hub_call_tool',arguments:{name:'echo',arguments:{name:'ok'}}}),env,hubAuth,server)).json();
  assert.equal(invokedBody.result.isError,undefined);
  assert.equal(calls.length,before+1);
  assert.equal(calls[calls.length-1].name,'echo');
  assert.deepEqual(calls[calls.length-1].args,{name:'ok'});

  const recursion=await processMcp(rpcRequest('tools/call',{name:'hub_call_tool',arguments:{name:'hub_call_tool',arguments:{}}}),env,hubAuth,server);
  assert.equal((await recursion.json()).error.code,-32602,'Hub tools cannot target each other');
  const unknown=await processMcp(rpcRequest('tools/call',{name:'hub_call_tool',arguments:{name:'huge'}}),env,hubAuth,server);
  assert.equal((await unknown.json()).error.code,-32602,'Unauthorized tools cannot be invoked through the hub');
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
