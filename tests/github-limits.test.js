import test from 'node:test';
import assert from 'node:assert/strict';
import {apiFetch,PublicError} from '../src/github.ts';

const originalFetch=globalThis.fetch;

function streamingResponse(totalChunks,chunkSize,status=200){
  let produced=0;
  return new Response(new ReadableStream({
    pull(controller){
      if(produced>=totalChunks){controller.close();return;}
      produced++;
      controller.enqueue(new TextEncoder().encode('x'.repeat(chunkSize)));
    },
  }),{status,headers:{'Content-Type':'application/json'}});
}

test('upstream responses are capped while streaming',async()=>{
  globalThis.fetch=async()=>streamingResponse(100,2048);
  try{
    await assert.rejects(()=>apiFetch('TEST_ONLY_TOKEN','/repos/acme/demo'),error=>error instanceof PublicError&&/too large/.test(error.message));
  }finally{globalThis.fetch=originalFetch;}
});

test('upstream responses under the cap still parse',async()=>{
  globalThis.fetch=async()=>new Response(JSON.stringify({full_name:'acme/demo'}),{status:200,headers:{'Content-Type':'application/json'}});
  try{
    const data=await apiFetch('TEST_ONLY_TOKEN','/repos/acme/demo');
    assert.equal(data.full_name,'acme/demo');
  }finally{globalThis.fetch=originalFetch;}
});

test('declared oversized upstream Content-Length is rejected before reading',async()=>{
  let pulls=0;
  globalThis.fetch=async()=>new Response(new ReadableStream({pull(controller){pulls++;controller.enqueue(new TextEncoder().encode('{}'));}},{highWaterMark:0}),{status:200,headers:{'Content-Length':'999999'}});
  try{
    await assert.rejects(()=>apiFetch('TEST_ONLY_TOKEN','/repos/acme/demo'),error=>error instanceof PublicError&&/too large/.test(error.message));
    assert.equal(pulls,0);
  }finally{globalThis.fetch=originalFetch;}
});
