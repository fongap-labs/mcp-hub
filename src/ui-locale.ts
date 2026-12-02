import {cookie} from './util.ts';
import zhCN from './i18n/zh-CN.json' with { type: 'json' };
import enUS from './i18n/en-US.json' with { type: 'json' };

export type UiLocale = 'zh-CN'|'en-US';
type Widen<T> = T extends string?string:T extends readonly (infer U)[]?Widen<U>[]:T extends object?{[K in keyof T]:Widen<T[K]>}:T;
export type UiCopy = Widen<typeof zhCN>;

const LOCALE_COOKIE='__Host-mcp-hub-locale';

export function getUiLocale(request: Request): UiLocale {
  return cookie(request,LOCALE_COOKIE)==='en-US'?'en-US':'zh-CN';
}

export function getUiCopy(request: Request): UiCopy {
  return (getUiLocale(request)==='en-US'?enUS:zhCN) as unknown as UiCopy;
}

export async function updateUiLocale(request: Request): Promise<Response> {
  if(request.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST','Cache-Control':'no-store'}});
  let data: FormData;
  try{data=await request.formData();}catch{return new Response(null,{status:400,headers:{'Cache-Control':'no-store'}});}
  const locale=data.get('locale');
  if(locale!=='zh-CN'&&locale!=='en-US')return new Response(null,{status:400,headers:{'Cache-Control':'no-store'}});
  const requestUrl=new URL(request.url);
  const returnTo=data.get('return_to');
  let location='/admin';
  if(typeof returnTo==='string'&&returnTo.startsWith('/')&&!returnTo.startsWith('//')){
    const destination=new URL(returnTo,requestUrl.origin);
    if(destination.origin===requestUrl.origin)location=destination.pathname+destination.search+destination.hash;
  }
  return new Response(null,{status:303,headers:{
    Location:location,
    'Cache-Control':'no-store',
    'Set-Cookie':`${LOCALE_COOKIE}=${locale}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`,
  }});
}

export function returnPath(request: Request): string {
  const url=new URL(request.url);
  return url.pathname+url.search;
}
