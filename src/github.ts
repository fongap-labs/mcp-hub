import {validOwner,validRepo} from './util.ts';
import {unseal} from './crypto.ts';
import type {Env} from './types.ts';
import {McpPublicError} from './gateway/errors.ts';
import {redact} from './gateway/redaction.ts';
import {responseTextLimited, BodyLimitError} from './http.ts';
import type {CredentialProvider} from './core/contracts.ts';
import {CredentialUnavailable} from './core/contracts.ts';
import type {NetworkPort} from './core/ports.ts';
import {assertSafeTarget} from './core/network-guard.ts';

export class PublicError extends McpPublicError { constructor(message: string) {super(message);this.name='PublicError';} }
export {redact};
export type GitHubKind = 'owner_identity' | 'repo' | 'issues' | 'issue' | 'pulls' | 'pull' | 'pull_files' | 'file' | 'directory' | 'branches' | 'commit' | 'compare' | 'check_runs' | 'workflow_runs' | 'workflow_jobs' | 'rulesets' | 'ruleset' | 'branch_protection' | 'releases' | 'release' | 'release_assets' | 'job_logs';
export interface GitHubPathArgs {
  owner: string;
  repo?: string;
  kind: GitHubKind;
  number?: number;
  runId?: number;
  jobId?: number;
  path?: string;
  ref?: string;
  base?: string;
  head?: string;
  state?: string;
  per_page?: number;
  page?: number;
}
export function githubPath({owner,repo,kind,number,runId,jobId,path,ref,base,head,state,per_page,page}: GitHubPathArgs): string {
  if(!validOwner(owner)) throw new PublicError('Invalid GitHub owner');
  const root='/repos/'+encodeURIComponent(owner);
  if(kind==='owner_identity') return '/users/'+encodeURIComponent(owner);
  if(!validRepo(repo)) throw new PublicError('Invalid repository name');
  const basePath=root+'/'+encodeURIComponent(repo);
  // GitHub REST pagination is page/per_page; cursors stay server-side.
  const paged=(query: string): string => query + (Number.isSafeInteger(page) && page! > 0 && page! <= 1000 ? '&page=' + page : '');
  const encodeRef=(value: unknown): string => {
    if(typeof value!=='string'||value.length<1||value.length>200||!/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(value)||value.split('/').some(segment=>segment==='.'||segment==='..')) throw new PublicError('Invalid Git ref');
    return value.split('/').map(encodeURIComponent).join('/');
  };
  if(kind==='repo') return basePath;
  if(kind==='branches') return paged(basePath+'/branches?per_page=50');
  if(kind==='commit') return basePath+'/commits/'+encodeRef(ref);
  if(kind==='compare') return basePath+'/compare/'+encodeRef(base)+'...'+encodeRef(head);
  if(kind==='check_runs') return paged(basePath+'/commits/'+encodeRef(ref)+'/check-runs?per_page=100');
  if(kind==='workflow_runs') return paged(basePath+'/actions/runs?per_page=50');
  if(kind==='workflow_jobs') {if(!Number.isSafeInteger(runId)||!runId||runId<1) throw new PublicError('Invalid workflow run id'); return basePath+'/actions/runs/'+runId+'/jobs?per_page=100';}
  if(kind==='job_logs') {if(!Number.isSafeInteger(jobId)||!jobId||jobId<1) throw new PublicError('Invalid job id'); return basePath+'/actions/jobs/'+jobId+'/logs';}
  if(kind==='rulesets') return paged(basePath+'/rulesets?per_page=50');
  if(kind==='ruleset') {if(!Number.isSafeInteger(number)||!number||number<1) throw new PublicError('Invalid ruleset id'); return basePath+'/rulesets/'+number;}
  if(kind==='branch_protection') return basePath+'/branches/'+encodeRef(ref)+'/protection';
  if(kind==='releases') return paged(basePath+'/releases?per_page=50');
  if(kind==='release') {if(!Number.isSafeInteger(number)||!number||number<1) throw new PublicError('Invalid release id'); return basePath+'/releases/'+number;}
  if(kind==='release_assets') {if(!Number.isSafeInteger(number)||!number||number<1) throw new PublicError('Invalid release id'); return basePath+'/releases/'+number+'/assets?per_page=100';}
  if(kind==='issues') return paged(basePath+'/issues?'+new URLSearchParams({state:state && ['open','closed','all'].includes(state)?state:'open',per_page:String(Math.min(50,Math.max(1,Number(per_page)||20)))}));
  if(kind==='issue') {if(!Number.isSafeInteger(number)||!number||number<1) throw new PublicError('Invalid issue number'); return basePath+'/issues/'+number;}
  if(kind==='pulls') return paged(basePath+'/pulls?'+new URLSearchParams({state:state && ['open','closed','all'].includes(state)?state:'open',per_page:String(Math.min(50,Math.max(1,Number(per_page)||20)))}));
  if(kind==='pull') {if(!Number.isSafeInteger(number)||!number||number<1) throw new PublicError('Invalid pull request number'); return basePath+'/pulls/'+number;}
  if(kind==='pull_files') {if(!Number.isSafeInteger(number)||!number||number<1) throw new PublicError('Invalid pull request number'); return basePath+'/pulls/'+number+'/files?per_page=100';}
  if(kind==='file') {
    if(typeof path!=='string'||path.length>1000||path.startsWith('/')||path.split('/').some(x=>!x||x==='.'||x==='..'||/[\\\0-\x1f]/.test(x))) throw new PublicError('Invalid file path');
    const target=basePath+'/contents/'+path.split('/').map(encodeURIComponent).join('/');
    return ref ? target+'?'+new URLSearchParams({ref:String(ref).slice(0,100)}) : target;
  }
  if(kind==='directory') {
    if(path!==undefined&&(typeof path!=='string'||path.length>1000||path.startsWith('/')||path.split('/').some(x=>!x||x==='.'||x==='..'||/[\\\0-\x1f]/.test(x)))) throw new PublicError('Invalid directory path');
    const target=basePath+'/contents'+(path?'/'+path.split('/').map(encodeURIComponent).join('/'):'');
    return ref ? target+'?'+new URLSearchParams({ref:String(ref).slice(0,100)}) : target;
  }
  throw new PublicError('Unsupported operation');
}
export interface GitHubApiOptions { method?: 'GET'|'POST'; body?: Record<string, unknown> }
export interface GitHubResponse { [key: string]: unknown; full_name?: string; private?: boolean; description?: string; default_branch?: string; login?: string; type?: string; number?: number; title?: string; html_url?: string; state?: string; }
const obj=(value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const field=(value: unknown, key: string): unknown => obj(value)[key];
export async function apiFetch<T = GitHubResponse>(token: string,path: string,options: GitHubApiOptions={},network?: NetworkPort): Promise<T> {
  const doFetch = network ? network.fetch.bind(network) : fetch;
  const response=await doFetch('https://api.github.com'+path,{
    method:options.method||'GET',
    headers:{'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'mcp-hub', ...(options.body?{'Content-Type':'application/json'}:{})},
    body:options.body?JSON.stringify(options.body):undefined,
    redirect:'error',
    signal:AbortSignal.timeout(12000)
  });
  if(!response.ok) throw new PublicError('GitHub request failed (HTTP '+response.status+'). Check this owner\'s Token permissions.');
  let raw: string;
  try {raw=await responseTextLimited(response,180000);}
  catch(error){if(error instanceof BodyLimitError)throw new PublicError('GitHub response too large');throw error;}
  try {return JSON.parse(raw) as T;} catch {throw new PublicError('Invalid response from GitHub');}
}
const GITHUB_LOG_HOST_SUFFIXES: readonly string[] = ['.githubusercontent.com', '.blob.core.windows.net'];
export interface GitHubTextOptions { maxBytes?: number; network?: NetworkPort }
/** Text variant of apiFetch for endpoints that redirect to signed storage,
 *  such as Actions job logs. The redirect target must be an allowlisted
 *  GitHub log host; the body is read with a hard byte limit. */
export async function apiFetchText(token: string,path: string,{maxBytes=200000,network}: GitHubTextOptions={}): Promise<string> {
  const doFetch = network ? network.fetch.bind(network) : fetch;
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'mcp-hub'};
  const first=await doFetch('https://api.github.com'+path,{headers,redirect:'manual',signal:AbortSignal.timeout(12000)});
  if(first.status===401) throw new PublicError('GitHub identity required');
  if(first.status===403||first.status===404) throw new PublicError('GitHub request failed (HTTP '+first.status+'). Check this owner\'s Token permissions.');
  let response=first;
  if(first.status>=300&&first.status<400) {
    const location=first.headers.get('Location');
    if(!location) throw new PublicError('Invalid response from GitHub');
    let target: URL;
    try { target=assertSafeTarget(location); } catch { throw new PublicError('Unexpected log host'); }
    if(!GITHUB_LOG_HOST_SUFFIXES.some(suffix=>target.hostname.endsWith(suffix))) throw new PublicError('Unexpected log host');
    response=await doFetch(target.href,{redirect:'error',signal:AbortSignal.timeout(12000)});
  }
  if(!response.ok) throw new PublicError('GitHub request failed (HTTP '+response.status+'). Check this owner\'s Token permissions.');
  try { return await responseTextLimited(response,maxBytes); }
  catch(error){ if(error instanceof BodyLimitError) throw new PublicError('GitHub response too large'); throw error; }
}
export async function getOwnerToken(env: Env,owner: string,credentials?: CredentialProvider): Promise<string> {  if(!validOwner(owner)) throw new PublicError('Invalid GitHub owner');
  if(credentials){
    try {
      const handle=await credentials.resolve({tenantId:'default',connectorId:'github',subject:owner.toLowerCase()});
      return await handle.withValue(async value=>value);
    } catch(error) {
      if(error instanceof CredentialUnavailable) throw new PublicError('No enabled GitHub connection configured for owner '+owner);
      throw error;
    }
  }
  const row=await env.MCP_DB.prepare('SELECT owner,key_id,iv,ciphertext FROM github_connections WHERE owner=? AND enabled=1').bind(owner.toLowerCase()).first();
  if(!row) throw new PublicError('No enabled GitHub connection configured for owner '+owner);
  return unseal(env,row);
}
export function summarize(kind: GitHubKind, data: unknown): unknown {
  if(kind==='repo') return {full_name:field(data,'full_name'),private:field(data,'private'),description:field(data,'description'),default_branch:field(data,'default_branch'),open_issues_count:field(data,'open_issues_count'),html_url:field(data,'html_url'),pushed_at:field(data,'pushed_at')};
  if(kind==='issue') return {number:field(data,'number'),title:field(data,'title'),state:field(data,'state'),body:field(data,'body'),html_url:field(data,'html_url'),created_at:field(data,'created_at'),updated_at:field(data,'updated_at'),user:field(field(data,'user'),'login')};
  if(kind==='issues') return (Array.isArray(data)?data:[]).filter(v=>!field(v,'pull_request')).map(v=>({number:field(v,'number'),title:field(v,'title'),state:field(v,'state'),html_url:field(v,'html_url'),updated_at:field(v,'updated_at')}));
  if(kind==='pull') return {number:field(data,'number'),title:field(data,'title'),state:field(data,'state'),merged:field(data,'merged'),body:field(data,'body'),html_url:field(data,'html_url'),base:field(field(data,'base'),'ref'),head:field(field(data,'head'),'ref'),updated_at:field(data,'updated_at')};
  if(kind==='pulls') return (Array.isArray(data)?data:[]).map(v=>({number:field(v,'number'),title:field(v,'title'),state:field(v,'state'),html_url:field(v,'html_url'),base:field(field(v,'base'),'ref'),head:field(field(v,'head'),'ref'),updated_at:field(v,'updated_at')}));
  if(kind==='releases') {
    return (Array.isArray(data)?data:[]).slice(0,50).map((v: unknown)=>{
      const assets=field(v,'assets');
      return {id:field(v,'id'),tag_name:field(v,'tag_name'),name:field(v,'name'),draft:field(v,'draft')===true,
        prerelease:field(v,'prerelease')===true,published_at:field(v,'published_at'),html_url:field(v,'html_url'),
        assets:(Array.isArray(assets)?assets:[]).slice(0,20).map((asset: unknown)=>({
          name:field(asset,'name'),size:field(asset,'size'),download_count:field(asset,'download_count'),
        }))};
    });
  }
  if(kind==='release') {
    return {id:field(data,'id'),tag_name:field(data,'tag_name'),name:field(data,'name'),
      target_commitish:field(data,'target_commitish'),draft:field(data,'draft')===true,
      prerelease:field(data,'prerelease')===true,published_at:field(data,'published_at'),html_url:field(data,'html_url')};
  }
  if(kind==='release_assets') {
    return (Array.isArray(data)?data:[]).slice(0,100).map((v: unknown)=>({
      id:field(v,'id'),name:field(v,'name'),size:field(v,'size'),download_count:field(v,'download_count'),
      content_type:field(v,'content_type'),updated_at:field(v,'updated_at'),
    }));
  }
  if(kind==='rulesets') {
    return (Array.isArray(data)?data:[]).slice(0,100).map((v: unknown)=>({
      id:field(v,'id'),name:field(v,'name'),target:field(v,'target'),enforcement:field(v,'enforcement'),updated_at:field(v,'updated_at'),
    }));
  }
  if(kind==='ruleset') {
    const rules=field(data,'rules');
    return {id:field(data,'id'),name:field(data,'name'),target:field(data,'target'),enforcement:field(data,'enforcement'),
      conditions:field(data,'conditions'),rule_count:(Array.isArray(rules)?rules:[]).length,
      rules:(Array.isArray(rules)?rules:[]).map((v: unknown)=>field(v,'type'))};
  }
  if(kind==='branch_protection') {
    const checks=field(data,'required_status_checks'), reviews=field(data,'required_pull_request_reviews');
    const enabled=(value: unknown): unknown=>field(value,'enabled');
    return {required_status_checks:checks?{strict:field(checks,'strict'),contexts:field(checks,'contexts')}:null,
      required_pull_request_reviews:reviews?{required_approving_review_count:field(reviews,'required_approving_review_count')}:null,
      enforce_admins:enabled(field(data,'enforce_admins')),allow_force_pushes:enabled(field(data,'allow_force_pushes')),
      allow_deletions:enabled(field(data,'allow_deletions')),required_conversation_resolution:enabled(field(data,'required_conversation_resolution'))};
  }
  if(kind==='workflow_runs') {
    const runs=field(data,'workflow_runs');
    return {total_count:field(data,'total_count'),
      workflow_runs:(Array.isArray(runs)?runs:[]).slice(0,50).map((v: unknown)=>({
        id:field(v,'id'),name:field(v,'name'),head_branch:field(v,'head_branch'),head_sha:field(v,'head_sha'),
        status:field(v,'status'),conclusion:field(v,'conclusion'),html_url:field(v,'html_url'),created_at:field(v,'created_at'),
      }))};
  }
  if(kind==='workflow_jobs') {
    const jobs=field(data,'jobs');
    return {total_count:field(data,'total_count'),
      jobs:(Array.isArray(jobs)?jobs:[]).slice(0,100).map((v: unknown)=>{
        const steps=field(v,'steps');
        return {id:field(v,'id'),name:field(v,'name'),status:field(v,'status'),conclusion:field(v,'conclusion'),
          html_url:field(v,'html_url'),started_at:field(v,'started_at'),completed_at:field(v,'completed_at'),
          failed_steps:(Array.isArray(steps)?steps:[]).filter((step: unknown)=>field(step,'conclusion')==='failure').map((step: unknown)=>field(step,'name'))};
      })};
  }
  if(kind==='check_runs') {
    const runs=field(data,'check_runs');
    return {total_count:field(data,'total_count'),
      check_runs:(Array.isArray(runs)?runs:[]).slice(0,100).map((v: unknown)=>({
        name:field(v,'name'),status:field(v,'status'),conclusion:field(v,'conclusion'),
        started_at:field(v,'started_at'),completed_at:field(v,'completed_at'),html_url:field(v,'html_url'),
      }))};
  }
  if(kind==='pull_files') {
    return (Array.isArray(data)?data:[]).slice(0,100).map((v: unknown)=>({
      filename:field(v,'filename'),status:field(v,'status'),additions:field(v,'additions'),
      deletions:field(v,'deletions'),changes:field(v,'changes'),previous_filename:field(v,'previous_filename'),
    }));
  }
  if(kind==='branches') return (Array.isArray(data)?data:[]).slice(0,100).map(v=>({name:field(v,'name'),sha:field(field(v,'commit'),'sha'),protected:field(v,'protected')===true}));
  if(kind==='commit') {
    const commit=field(data,'commit');
    const parents=field(data,'parents');
    return {sha:field(data,'sha'),message:field(commit,'message'),
      author:field(field(commit,'author'),'name'),date:field(field(commit,'author'),'date'),
      parents:(Array.isArray(parents)?parents:[]).map((v: unknown)=>field(v,'sha'))};
  }
  if(kind==='compare') {
    const commits=field(data,'commits'), files=field(data,'files');
    return {status:field(data,'status'),ahead_by:field(data,'ahead_by'),behind_by:field(data,'behind_by'),total_commits:field(data,'total_commits'),
      commits:(Array.isArray(commits)?commits:[]).slice(0,50).map((v: unknown)=>({sha:field(v,'sha'),message:field(field(v,'commit'),'message')})),
      files:(Array.isArray(files)?files:[]).slice(0,100).map((v: unknown)=>({filename:field(v,'filename'),status:field(v,'status'),additions:field(v,'additions'),deletions:field(v,'deletions'),changes:field(v,'changes')}))};
  }
  if(kind==='file') {
    if(field(data,'type')!=='file' || field(data,'encoding')!=='base64' || Number(field(data,'size'))>25000) throw new PublicError('Not a supported file or file is too large');
    return {path:field(data,'path'),sha:field(data,'sha'),encoding:'base64',content:field(data,'content')};
  }
  if(kind==='directory') {
    if(!Array.isArray(data)) throw new PublicError('Not a directory');
    return data.slice(0,100).map(v=>({name:field(v,'name'),path:field(v,'path'),type:field(v,'type'),size:field(v,'size'),sha:field(v,'sha')}));
  }
  return data;
}
