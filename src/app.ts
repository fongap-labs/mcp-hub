import type { Env } from './types.ts';
import {json,html,escapeHtml} from './util.ts';
import {BRAND_ICON} from './brand.ts';
import {accessIdentityFromWorker,type WorkerAccessContext} from './access.ts';
import {cloudflareMfaOnly} from './auth-mode.ts';
import {runtimeCryptoReady} from './crypto.ts';
import {getUiCopy,getUiLocale,returnPath,updateUiLocale} from './ui-locale.ts';
import {renderAccessDenied,renderLanguageSwitcher} from './admin-render.ts';
import {protectedMetadata,serverMetadata,registerClient,authorizeGet,authorizePost,tokenEndpoint,revokeToken,validateMcpToken,challenge,cleanExpired} from './oauth.ts';
import {adminRoute,adminPage} from './admin.ts';
import {benchmarkReportPage,submitBenchmarkReport} from './control/benchmark-report.ts';
import {diagnosticsPage} from './admin-diagnostics.ts';
import {approvalsPage} from './admin-approvals.ts';
import {runnersPage} from './admin-runners.ts';
import {skillsAction,skillsPage} from './admin-skills.ts';
import {serverForPath,serverForMetadata,moduleForAdminPath} from './gateway/registry.ts';
import {processMcp} from './gateway/router.ts';
import {createServerRuntime} from './gateway/runtime.ts';
import {logFailure} from './observability.ts';
import {LANDING_CSS,landingPage} from './landing.ts';
import {heartbeatRunner,registerRunner} from './control/runner-registry.ts';
import {acceptRunnerDispatch,cancelDispatch,consumeDispatchQueue,createDispatch,getDispatchStatus,maintainDispatches,
  nextRunnerDispatch,reconcileDispatch,renewRunnerDispatch,rejectRunnerDispatch,reportRunnerQuota} from './control/dispatch.ts';

// Browser navigations get an actionable message rather than raw JSON. API
// clients retain their existing JSON error contract. Authentication remains
// fail-closed and this response never starts a new login session.
function accessDenied(request: Request,isMfaOnly: boolean): Response {
  const accept=request.headers.get('Accept')||'';
  if(request.method!=='GET'||!accept.includes('text/html')) {
    return json({error:'Cloudflare Access required'},403);
  }
  const locale=getUiLocale(request),ui=getUiCopy(request);
  const languageSwitcher=renderLanguageSwitcher(ui,locale,returnPath(request),escapeHtml);
  return html(renderAccessDenied(ui,isMfaOnly,languageSwitcher),403);
}

/** Application assembly: the Worker entry only exports this object. */
export function createWorkerApp() {
  return {
    async fetch(request: Request,env: Env,ctx?: WorkerAccessContext): Promise<Response> {
      try {
        const url=new URL(request.url), path=url.pathname;
        if(path==='/language')return updateUiLocale(request);
        if(path==='/brand/icon.svg'&&request.method==='GET')return new Response(BRAND_ICON,{headers:{'Content-Type':'image/svg+xml; charset=utf-8','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'}});
        if(path==='/brand/landing.css'&&request.method==='GET')return new Response(LANDING_CSS,{headers:{'Content-Type':'text/css; charset=utf-8','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'}});
        // Browser navigation of the root shows a static public page; MCP
        // clients never send Accept: text/html and keep the protocol path.
        if(path==='/'&&request.method==='GET'&&!request.headers.get('Authorization')&&(request.headers.get('Accept')||'').includes('text/html'))return landingPage(request);
        if(path==='/health'&&request.method==='GET'){
          // Deployment readiness must verify key material can actually be
          // imported. Presence-only checks allowed a green deploy even when
          // /admin/api/public-key failed with a 503 invalid RSA private JWK.
          const baseReady=Boolean(env.MCP_DB && env.MCP_PUBLIC_URL &&
            env.MCP_ACCESS_ISSUER && env.MCP_ACCESS_AUD &&
            (cloudflareMfaOnly(env)||env.MCP_TOTP_SECRET) && env.MCP_COOKIE_KEY);
          const ready=baseReady && await runtimeCryptoReady(env);
          return json({status:ready?'ok':'unavailable',ready,build:env.MCP_BUILD_SHA||null,
            dispatchEnabled:Boolean(env.MCP_RUNTIME_KEY&&env.MCP_RUNTIME_KEY.length>=32&&env.MCP_DISPATCH_QUEUE),
            isolated:env.MCP_ISOLATED_MODE==='enabled'},ready?200:503);
        }
        const serviceAdmin=moduleForAdminPath(path);
        // Cloudflare Access protects browser routes; local TOTP remains the
        // default until independent Access MFA has been verified and activated.
        if(path==='/authorize'||path==='/admin'||path.startsWith('/admin/')||serviceAdmin){
          const isMfaOnly=cloudflareMfaOnly(env);
          if(!(await accessIdentityFromWorker(request,env,ctx)))return accessDenied(request,isMfaOnly);
        }
        const metadataServer=serverForMetadata(path);
        if(metadataServer)return protectedMetadata(env,metadataServer);
        if(path==='/.well-known/oauth-authorization-server')return serverMetadata(env);
        if(path==='/oauth/register'&&request.method==='POST')return registerClient(request,env);
        if(path==='/oauth/token'&&request.method==='POST')return tokenEndpoint(request,env);
        if(path==='/oauth/revoke'&&request.method==='POST')return revokeToken(request,env);
        if(path==='/runner/register'&&request.method==='POST')return registerRunner(request,env);
        if(path==='/runner/heartbeat'&&request.method==='POST')return heartbeatRunner(request,env);
        if(path==='/runner/quota'&&request.method==='POST')return reportRunnerQuota(request,env);
        if(path==='/runner/dispatches/next'&&request.method==='GET')return nextRunnerDispatch(request,env);
        if(path==='/runner/dispatches/accept'&&request.method==='POST')return acceptRunnerDispatch(request,env);
        if(path==='/runner/dispatches/reject'&&request.method==='POST')return rejectRunnerDispatch(request,env);
        if(path==='/runner/dispatches/renew'&&request.method==='POST')return renewRunnerDispatch(request,env);
        if(path==='/control/dispatch'&&request.method==='POST')return createDispatch(request,env);
        if(path==='/control/dispatch'&&request.method==='GET')return getDispatchStatus(request,env);
        if(path==='/control/dispatch/cancel'&&request.method==='POST')return cancelDispatch(request,env);
        if(path==='/control/dispatch/reconcile'&&request.method==='POST')return reconcileDispatch(request,env);
        if(path==='/control/benchmark/report'&&request.method==='POST')return submitBenchmarkReport(request,env);
        if(path==='/authorize')return request.method==='GET'?authorizeGet(request,env):request.method==='POST'?authorizePost(request,env):json({error:'Method not allowed'},405);
        // Service admin is nested under /admin, so it must be dispatched
        // before the generic /admin route. Unknown services still return 404.
        if(serviceAdmin)return request.method==='GET'
          ? adminPage(request,env,serviceAdmin)
          : json({error:'Not found'},404);
        if(path==='/admin/benchmark'&&request.method==='GET')return benchmarkReportPage(request,env);
        if(path==='/admin/diagnostics'&&request.method==='GET')return diagnosticsPage(request,env);
        if(path==='/admin/approvals'&&request.method==='GET')return approvalsPage(request,env);
        if(path==='/admin/runners'&&request.method==='GET')return runnersPage(request,env);
        if(path==='/admin/skills'&&request.method==='GET')return skillsPage(request,env);
        if(path.startsWith('/admin/skills/')&&request.method==='POST')return skillsAction(request,env,path);
        if(path==='/admin'||path.startsWith('/admin/'))return await adminRoute(request,env);
        const mcpServer=serverForPath(path);
        if(mcpServer){
          const auth=await validateMcpToken(request,env,mcpServer);
          if(!auth)return challenge(env,mcpServer);
          return processMcp(request,env,auth,mcpServer,createServerRuntime(env,mcpServer));
        }
        return json({error:'Not found'},404);
      } catch (error) {
        // Raw exceptions can contain sensitive data; the logger redacts and
        // bounds the message before it reaches the platform log stream.
        logFailure('http', error);
        return json({error:'Internal error'},500);
      }
    },
    async queue(batch: Parameters<typeof consumeDispatchQueue>[0],env: Env): Promise<void> {
      await consumeDispatchQueue(batch,env);
    },
    async scheduled(event: {cron?:string},env: Env): Promise<void> {
      if(event.cron==='* * * * *') { try{await maintainDispatches(env);}catch(error){logFailure('scheduled:dispatch-maintenance',error);} }
      if(event.cron==='0 4 * * *'||!event.cron) { try{await cleanExpired(env);}catch(error){logFailure('scheduled:cleanup',error);} }
    },
  };
}
