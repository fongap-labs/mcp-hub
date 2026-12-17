import type {AdminSession, DbRow} from './types.ts';
import type {McpModule, McpServer} from './gateway/types.ts';
import type {UiCopy, UiLocale} from './ui-locale.ts';

function attribute(name: string,value: unknown,escapeHtml: (value: unknown)=>string): string {
  return `${name}="${escapeHtml(value)}"`;
}

function serverTitle(copy: UiCopy,id: string): string {
  return id==='default'?copy.SERVER_TITLE.default:id==='github'?copy.SERVER_TITLE.github:copy.SERVER_TITLE.unknown;
}

function policyList(value: unknown): string[] {
  try {
    const parsed=JSON.parse(String(value));
    return Array.isArray(parsed)?parsed.filter((item):item is string=>typeof item==='string'):[];
  } catch {
    return [];
  }
}

export function renderLanguageSwitcher(copy: UiCopy,locale: UiLocale,returnTo: string,escapeHtml: (value: unknown)=>string): string {
  return `<form id="language-switch" method="post" action="/language"><input type="hidden" name="return_to" ${attribute('value',returnTo,escapeHtml)}><label class="language-label" for="ui-language">${copy.LANGUAGE_SWITCHER.label}</label><select id="ui-language" name="locale"><option ${attribute('value','zh-CN',escapeHtml)}${locale==='zh-CN'?' selected':''}>${copy.LANGUAGE_SWITCHER.zhOption}</option><option ${attribute('value','en-US',escapeHtml)}${locale==='en-US'?' selected':''}>${copy.LANGUAGE_SWITCHER.enOption}</option></select><button class="secondary" type="submit">${copy.LANGUAGE_SWITCHER.submit}</button></form>`;
}

export function renderAccessDenied(copy: UiCopy,isMfaOnly: boolean,languageSwitcher: string): string {
  const {ACCESS_DENIED: text,UI_LOCALE: locale}=copy;
  const prompt=isMfaOnly?text.mfaPrompt:text.totpPrompt;
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MCP Hub · ${text.title}</title><link rel="stylesheet" href="/admin/app.css"></head><body><main><h1>${text.title}</h1><p>${prompt}</p><p>${text.existingSession}</p><p><a href="/admin">${text.retry}</a></p>${languageSwitcher}</main></body></html>`;
}

export function renderAdminLogin(copy: UiCopy,view: {BRAND_HEAD: string;BRAND_NAME: string;BRAND_HEADER: string;languageSwitcher: string;errorMessage?: string}): string {
  const {BRAND_HEAD,BRAND_NAME,BRAND_HEADER,languageSwitcher,errorMessage=''}=view;
  return `<!doctype html><html lang="${copy.UI_LOCALE}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${BRAND_HEAD}<title>${BRAND_NAME} · ${copy.ADMIN_LOGIN.title}</title><link rel="stylesheet" href="/admin/app.css"><main><header>${BRAND_HEADER}${languageSwitcher}</header><h2>${copy.ADMIN_LOGIN.title}</h2><p>${copy.ADMIN_LOGIN.description}</p>${errorMessage}<form method="post" action="/admin/login"><label>${copy.ADMIN_LOGIN.codeLabel}<input name="totp_code" type="text" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="one-time-code" required></label><button>${copy.ADMIN_LOGIN.submit}</button></form></main></html>`;
}

export function renderClientRow(copy: UiCopy,c: DbRow,escapeHtml: (value: unknown)=>string,catalog: Array<{id: string;description: string;resources: Array<{id: string;path: string;title: string}>;tools: Array<{id: string;name: string;description: string}>}>,account?: {activeAccessTokens: number;activeRefreshTokens: number;activeGrants: number;nextExpiry: number | null;replayRisk: boolean}): string {
  const resources=new Set(policyList(c.allowed_resources)),tools=new Set(policyList(c.allowed_tools));
  const moduleOptions=catalog.map(module=>{
    const moduleName=module.id==='github'?copy.SERVICE_ADMIN_COPY.githubName:escapeHtml(module.id);
    const resourceFields=module.resources.map(resource=>`<label class="policy-option"><input class="resource-grant" type="checkbox" ${attribute('value',resource.id,escapeHtml)}${resources.has(resource.id)?' checked':''}>${escapeHtml(serverTitle(copy,resource.id))} <code>${escapeHtml(resource.path||'/')}</code></label>`).join('');
    const toolFields=module.tools.map(tool=>{
      const description=(copy.TOOL_DESCRIPTIONS as Record<string,string>)[tool.name]||copy.SERVICE_DIRECTORY.genericDescription;
      return `<label class="policy-option"><input class="tool-grant" type="checkbox" ${attribute('value',tool.id,escapeHtml)}${tools.has(tool.id)?' checked':''}><span><strong>${escapeHtml(tool.name)}</strong><span class="muted"> · ${escapeHtml(description)}</span></span></label>`;
    }).join('')||`<p class="muted">${copy.CLIENT_ROW.noTools}</p>`;
    return `<fieldset><legend>${moduleName} ${copy.SERVICE_DIRECTORY.titleSuffix}</legend><div class="policy-label">${copy.CLIENT_ROW.resourceGrant}</div>${resourceFields}<div class="policy-label">${copy.CLIENT_ROW.toolGrant}</div>${toolFields}</fieldset>`;
  }).join('');
  const state=c.approved?copy.CLIENT_ROW.approved:copy.CLIENT_ROW.pending;
  const owners=policyList(c.allowed_owners).join(', ')||copy.CLIENT_ROW.none;
  const accountBlock=account===undefined?'':`<div class="muted account">${copy.CLIENT_ROW.accountsLabel}: ${copy.CLIENT_ROW.accessTokensLabel} ${account.activeAccessTokens} · ${copy.CLIENT_ROW.refreshTokensLabel} ${account.activeRefreshTokens} · ${copy.CLIENT_ROW.grantsLabel} ${account.activeGrants} · ${copy.CLIENT_ROW.nextExpiryLabel} ${account.nextExpiry===null?copy.CLIENT_ROW.none:new Date(account.nextExpiry*1000).toISOString().slice(0,19).replace('T',' ')+' UTC'}${account.replayRisk?' · <strong class="danger">'+copy.CLIENT_ROW.replayRiskLabel+'</strong>':''}</div>`;
  return `<tr><td>${escapeHtml(c.client_name)}<div class="muted"><code>${escapeHtml(c.client_id)}</code></div>${accountBlock}</td><td>${escapeHtml(JSON.parse(String(c.redirect_uris)).join(', '))}</td><td>${state}</td><td>${escapeHtml(owners)}</td><td><details><summary>${copy.CLIENT_ROW.configure}</summary><form class="client-policy" data-client="${escapeHtml(c.client_id)}"><label>${copy.CLIENT_ROW.allowedOwners}<input class="client-owners" type="text" ${attribute('value',policyList(c.allowed_owners).join(', '),escapeHtml)}></label><label class="policy-option"><input class="client-write" type="checkbox"${c.allow_write?' checked':''}>${copy.CLIENT_ROW.writePermission}</label>${moduleOptions}<button type="submit">${copy.CLIENT_ROW.saveAndRevoke}</button></form></details> <button type="button" class="revoke-client danger" data-client="${escapeHtml(c.client_id)}">${copy.CLIENT_ROW.revoke}</button> <button type="button" class="delete-client danger" data-client="${escapeHtml(c.client_id)}" data-client-name="${escapeHtml(c.client_name)}">${copy.CLIENT_ROW.delete}</button></td></tr>`;
}

export function renderPendingRow(copy: UiCopy,r: DbRow,escapeHtml: (value: unknown)=>string): string {
  const processing=r.status==='processing';
  const review=processing
    ? `<span class="muted">${copy.PENDING_ROW.processing}</span> <button type="button" class="reconcile-operation danger" data-operation="${escapeHtml(r.id)}">${copy.PENDING_ROW.reconcile}</button>`
    : `<button type="button" class="approve-operation" data-operation="${escapeHtml(r.id)}">${copy.PENDING_ROW.approve}</button> <button type="button" class="deny-operation danger" data-operation="${escapeHtml(r.id)}">${copy.PENDING_ROW.deny}</button>`;
  const expires=processing?'-':`${escapeHtml(new Date(r.expires_at*1000).toISOString().slice(11,19))} UTC`;
  return `<tr><td>${escapeHtml(r.owner+'/'+r.repo)}</td><td><strong>${escapeHtml(r.title)}</strong><div class="muted">${escapeHtml(r.body.slice(0,300))}</div></td><td>${expires}</td><td>${review}</td></tr>`;
}

export function renderConnectionRow(copy: UiCopy,r: DbRow,escapeHtml: (value: unknown)=>string): string {
  const kind=r.owner_kind==='Organization'?copy.SERVICE_ADMIN_COPY.organizationLabel:copy.SERVICE_ADMIN_COPY.userLabel;
  const state=r.enabled?copy.CONNECTION_ROW.enabled:copy.CONNECTION_ROW.disabled;
  const action=r.enabled?copy.CONNECTION_ROW.disabled:copy.CONNECTION_ROW.enabled;
  return `<tr><td>${escapeHtml(r.owner)}</td><td>${kind}</td><td>${state}</td><td>${new Date(r.updated_at*1000).toISOString().slice(0,10)}</td><td><button type="button" class="toggle" data-owner="${escapeHtml(r.owner)}" data-enabled="${r.enabled?'0':'1'}">${action}</button> <button type="button" class="delete danger" data-owner="${escapeHtml(r.owner)}">${copy.CONNECTION_ROW.delete}</button></td></tr>`;
}

export function renderServiceDirectoryCard(copy: UiCopy,module: McpModule,escapeHtml: (value: unknown)=>string): string {
  const moduleName=module.id==='github'?copy.SERVICE_ADMIN_COPY.githubName:escapeHtml(module.id);
  const description=copy.SERVICE_DIRECTORY.genericDescription;
  const endpoints=module.endpoints.map(endpoint=>'<code>'+escapeHtml(endpoint.path)+'</code>').join(copy.SERVICE_ADMIN_COPY.endpointSeparator);
  return `<article class="service-card"><h3>${moduleName} ${copy.SERVICE_DIRECTORY.titleSuffix}</h3><p>${escapeHtml(description)}</p><p class="muted">${copy.SERVICE_DIRECTORY.endpointPrefix}${endpoints}</p><a href="/admin/${encodeURIComponent(module.id)}">${copy.SERVICE_DIRECTORY.manage}</a></article>`;
}

export function renderAdminDocument(copy: UiCopy,view: {session: AdminSession;BRAND_HEAD: string;BRAND_NAME: string;BRAND_HEADER: string;languageSwitcher: string;clientRows: string;pendingRows: string;serviceCards: string},escapeHtml: (value: unknown)=>string): string {
  const {session,BRAND_HEAD,BRAND_NAME,BRAND_HEADER,languageSwitcher,clientRows,pendingRows,serviceCards}=view;
  const text=copy.ADMIN_PAGE;
  const csrf=attribute('value',session.csrf,escapeHtml);
  return `<!doctype html><html lang="${copy.UI_LOCALE}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="csrf-token" content="${session.csrf}">${BRAND_HEAD}<title>${BRAND_NAME} · ${text.title}</title><link rel="stylesheet" href="/admin/app.css"></head><body><main class="admin-shell"><header>${BRAND_HEADER}${languageSwitcher}<form id="logout" method="post" action="/admin/logout"><input type="hidden" name="csrf" ${csrf}><button class="secondary">${text.logout}</button></form></header><div class="section-heading"><h2>${text.title}</h2><p>${text.intro}</p></div><section class="panel"><h2>${text.serviceManagement}</h2><div class="service-directory">${serviceCards||`<p>${text.noServices}</p>`}</div></section><section class="panel"><h2>${text.authorizedClients}</h2><p>${text.clientIntro}</p><div class="table-wrap"><table><thead><tr><th>${text.client}</th><th>${text.redirectUri}</th><th>${text.status}</th><th>${text.authorizedOwners}</th><th>${text.actions}</th></tr></thead><tbody>${clientRows||`<tr><td colspan="5">${text.noClients}</td></tr>`}</tbody></table></div><p class="muted">${text.authorizationHint}</p></section><section class="panel"><h2>${text.manualApproval}</h2><p>${text.approvalIntro}</p><div class="table-wrap"><table><thead><tr><th>${text.repository}</th><th>${text.operation}</th><th>${text.expires}</th><th>${text.review}</th></tr></thead><tbody>${pendingRows||`<tr><td colspan="4">${text.noPending}</td></tr>`}</tbody></table></div></section><section class="panel"><h2>${text.keyRotation}</h2><p>${text.keyRotationIntro}</p><button type="button" id="rekey" class="secondary">${text.migrateOldKeys}</button></section><p id="result" role="status" aria-live="polite"></p><p class="muted">${text.sessionNotice}</p></main><script src="/admin/app.js" defer></script></body></html>`;
}

export function renderRunnerSection(copy: UiCopy,runnerRows: string): string {
  const text=copy.RUNNER_SECTION;
  const placeholder=attribute('placeholder',text.capabilityPlaceholder,value=>String(value));
  return `<h2>${text.title}</h2><p>${text.description}</p><table><thead><tr><th>${text.runner}</th><th>${text.capabilities}</th><th>${text.concurrency}</th><th>${text.status}</th><th>${text.heartbeat}</th><th>${text.actions}</th></tr></thead><tbody>${runnerRows||`<tr><td colspan="6">${text.empty}</td></tr>`}</tbody></table><form id="runner-add"><label>${text.name}<input name="displayName" maxlength="80" required></label><label>${text.allowedCapabilities}<input name="capabilities" ${placeholder} required></label><label>${text.maxConcurrency}<input name="maxConcurrency" type="number" min="1" max="128" value="1" required></label><button>${text.issueCredential}</button></form>`;
}

export function renderRunnerRow(copy: UiCopy,runner: {displayName: string;runnerId: string;capabilities: readonly string[];activeConcurrency: number;maxConcurrency: number;availability: string;observedAt: string|null},escapeHtml: (value: unknown)=>string): string {
  const text=copy.RUNNER_ROW;
  const status=(text as Record<string,unknown>)[runner.availability]||text.unknown;
  const seen=runner.observedAt?new Date(runner.observedAt).toISOString().slice(0,19).replace('T',' ')+' UTC':text.neverReported;
  const action=runner.availability==='unavailable'?`<span>${text.unavailable}</span>`:`<button type="button" class="revoke-runner danger" data-runner="${escapeHtml(runner.runnerId)}">${text.revoke}</button>`;
  return `<tr><td><strong>${escapeHtml(runner.displayName)}</strong><div><code>${escapeHtml(runner.runnerId)}</code></div></td><td>${escapeHtml(runner.capabilities.join(', '))}</td><td>${runner.activeConcurrency}/${runner.maxConcurrency}</td><td>${escapeHtml(status)}</td><td>${escapeHtml(seen)}</td><td>${action}</td></tr>`;
}

export function renderServiceToolsSection(copy: UiCopy,tools: readonly {name: string;description: string;risk?: string}[],moduleId: string,escapeHtml: (value: unknown)=>string): string {
  const text=copy.SERVICE_ADMIN_COPY;
  const rows=tools.map(tool=>`<tr><td><code>${escapeHtml(tool.name)}</code></td><td><code>${escapeHtml(moduleId+':'+tool.name)}</code></td><td>${escapeHtml(tool.risk||'read')}</td><td>${escapeHtml(tool.description)}</td></tr>`).join('');
  return `<section class="panel"><h2>${text.toolsTitle}</h2><div class="table-wrap"><table><thead><tr><th>${text.toolNameLabel}</th><th>${text.policyIdLabel}</th><th>${text.riskLabel}</th><th>${text.descriptionLabel}</th></tr></thead><tbody>${rows||`<tr><td colspan="4">${text.toolsEmpty}</td></tr>`}</tbody></table></div></section>`;
}

export function renderServiceAdminDocument(copy: UiCopy,view: {session: AdminSession;locale: UiLocale;languageSwitcher: string;BRAND_HEAD: string;BRAND_NAME: string;BRAND_HEADER: string;service: McpModule;rows: string;toolsRows: string},escapeHtml: (value: unknown)=>string): string {
  const {session,locale,languageSwitcher,BRAND_HEAD,BRAND_NAME,BRAND_HEADER,service,rows,toolsRows}=view;
  const text=copy.SERVICE_ADMIN_COPY;
  const displayName=service.id==='github'?text.githubName:service.id;
  const description=service.id==='github'?text.githubDescription:copy.SERVICE_DIRECTORY.genericDescription;
  const endpointList=service.endpoints.map(endpoint=>'<code>'+escapeHtml(endpoint.path)+'</code>').join(text.endpointSeparator);
  const github=service.id==='github';
  const settings=github?`<section class="panel"><h2>${text.connectionsTitle}</h2><p>${text.githubDescription}</p><div class="table-wrap"><table><thead><tr><th>${text.ownerLabel}</th><th>${text.typeLabel}</th><th>${text.statusLabel}</th><th>${text.updatedLabel}</th><th>${text.actionsLabel}</th></tr></thead><tbody>${rows||`<tr><td colspan="5">${text.connectionsEmpty}</td></tr>`}</tbody></table></div></section><section class="panel"><h2>${text.addConnectionTitle}</h2><p>${text.addConnectionDescription}</p><form id="add"><label>${text.ownerLabel}<input name="owner" type="text" maxlength="39" autocomplete="off" required></label><label>${text.accountTypeLabel}<select name="kind"><option ${attribute('value','Organization',escapeHtml)}>${text.organizationLabel}</option><option ${attribute('value','User',escapeHtml)}>${text.userLabel}</option></select></label><label>${text.tokenLabel}<input name="token" type="password" autocomplete="off" spellcheck="false" required></label><button type="submit">${text.saveEncryptedLabel}</button></form><p class="muted">${text.encryptionDescription}</p></section>`:`<section class="panel"><h2>${text.settingsTitle}</h2><p>${text.emptySettingsDescription}</p></section>`;
  const csrf=attribute('value',session.csrf,escapeHtml);
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="csrf-token" content="${session.csrf}">${BRAND_HEAD}<title>${escapeHtml(displayName)} · ${BRAND_NAME}</title><link rel="stylesheet" href="/admin/app.css"></head><body><main class="admin-shell"><header>${BRAND_HEADER}${languageSwitcher}<form id="logout" method="post" action="/admin/logout"><input type="hidden" name="csrf" ${csrf}><button class="secondary">${text.logoutLabel}</button></form></header><nav class="breadcrumbs"><a href="/admin">${text.hubAdminLabel}</a> / <span>${escapeHtml(displayName)} ${text.serviceAdminLabel}</span></nav><div class="section-heading"><h2>${escapeHtml(displayName)} ${text.serviceTitle}</h2><p>${escapeHtml(description)} · ${text.endpointLabel}: ${endpointList}</p></div>${settings}${toolsRows}<p id="result" role="status" aria-live="polite"></p><p class="muted">${text.hubAdminDescription} <a href="/admin">${text.hubAdminLabel}</a>.</p></main><script src="/admin/app.js" defer></script></body></html>`;
}

export function renderOAuthForm(copy: UiCopy,view: {escapeHtml: (value: unknown)=>string;client: DbRow;redirectUri: string;allowedOwners: string[];id: string;allowWrite: boolean;server: McpServer;grantedTools: string[];requireTotp?: boolean}): string {
  const {escapeHtml,client,redirectUri,allowedOwners,id,allowWrite,server,grantedTools,requireTotp=true}=view;
  const text=copy.OAUTH_FORM;
  const request= text.clientRequest.replace('{client}',`<strong>${escapeHtml(client.client_name)}</strong>`).replace('{server}',`<strong>${escapeHtml(serverTitle(copy,server.id))}</strong>`);
  const owners=allowedOwners.length?`<p>${text.owners}<strong>${escapeHtml(allowedOwners.join(', '))}</strong>. ${text.tokenPrivacy}</p>`:'';
  const codeField=requireTotp?`<label>${text.oneTimeCode}<input name="totp_code" type="text" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="one-time-code" required></label>`:`<p>${text.accessMfaComplete}</p>`;
  const writeField=allowWrite?`<label><input type="checkbox" name="allow_write" ${attribute('value','yes',escapeHtml)}>${text.writeOperations}（${text.writeApproval}）</label>`:'';
  const requestField=attribute('value',id,escapeHtml);
  return `<p>${request}</p><p>${text.resource}<code>${escapeHtml(server.resourcePath||'/')}</code> · ${text.redirect}<code>${escapeHtml(redirectUri)}</code></p><p>${text.grantedTools}<strong>${escapeHtml(grantedTools.join(', ')||text.none)}</strong></p>${owners}<p>${text.grant}</p><form method="post" action="/authorize"><input type="hidden" name="request_id" ${requestField}>${codeField}<label><input type="checkbox" name="read" checked disabled>${text.readTools}</label>${writeField}<button type="submit">${text.authorize}</button></form><p class="muted">${text.unknownClient}</p>`;
}
