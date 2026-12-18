import type { Env, AdminSession } from './types.ts';
import { equals, escapeHtml, html, json, originOk } from './util.ts';
import { getSession } from './admin.ts';
import { getUiCopy, getUiLocale, type UiCopy } from './ui-locale.ts';
import {
  grantEntitlement, pinSkill, proposeUpgrade, readEntitlements, readSkillCatalog,
  registerSkill, resolveUpgrade, revokeEntitlement, transitionSkill, unpinSkill,
  type SkillCatalogEntry,
} from './control/skill-entitlements.ts';

/**
 * Admin management for skill versions and commercial entitlements. Pages and
 * form actions require an Access-backed admin session; every mutation also
 * requires the CSRF nonce and a same-origin request. Only declarations are
 * managed here: no skill code, rule internals or credentials are displayed.
 */

const MAX_FIELD = 500;

function field(value: FormDataEntryValue | null, max = MAX_FIELD): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function csrfInput(session: AdminSession): string {
  return `<input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">`;
}

function skillRow(copy: UiCopy, skill: SkillCatalogEntry, csrf: string): string {
  const text = copy.SKILLS_ADMIN;
  const labels: Record<string, string> = { enable: text.enable, disable: text.disable, retire: text.retire };
  const pin = skill.pinVersion === null ? '' : `<span class="muted">${escapeHtml(text.pinned)}: ${escapeHtml(skill.pinVersion)}</span>`;
  const upgrade = skill.pendingUpgrade === null ? '' : `<span class="muted">${escapeHtml(text.upgrade)}: ${escapeHtml(skill.pendingUpgrade)}</span>`;
  const transitions = ['enable', 'disable', 'retire'].map(action => {
    const disabled = action === 'enable' ? skill.state === 'enabled' : action === 'disable' ? skill.state === 'disabled' : skill.state === 'retired';
    return `<button type="submit" name="action" value="${action}"${disabled ? ' disabled' : ''}>${escapeHtml(labels[action])}</button>`;
  }).join(' ');
  const csrfField = `<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">`;
  return `<tr><td><strong>${escapeHtml(skill.skillId)}</strong><div class="muted">${escapeHtml(skill.provider)} · ${escapeHtml(skill.capabilityType)} · ${escapeHtml(skill.description)}</div></td>` +
    `<td><code>${escapeHtml(skill.version)}</code></td><td>${escapeHtml(skill.dataClassification)} / ${escapeHtml(skill.availabilityClass)}</td><td>${escapeHtml(skill.state)}</td>` +
    `<td>${pin}${upgrade}</td><td>` +
    `<form method="post" action="/admin/skills/transition">${csrfField}<input type="hidden" name="skillId" value="${escapeHtml(skill.skillId)}"><input type="hidden" name="version" value="${escapeHtml(skill.version)}">${transitions}</form>` +
    `<form method="post" action="/admin/skills/pin">${csrfField}<input type="hidden" name="skillId" value="${escapeHtml(skill.skillId)}"><input name="version" placeholder="${escapeHtml(text.pinPlaceholder)}" maxlength="100" size="8"><button type="submit">${escapeHtml(text.pinAction)}</button></form>` +
    (skill.pinVersion === null ? '' : `<form method="post" action="/admin/skills/unpin">${csrfField}<input type="hidden" name="skillId" value="${escapeHtml(skill.skillId)}"><button type="submit">${escapeHtml(text.unpin)}</button></form>`) +
    (skill.pendingUpgrade === null
      ? `<form method="post" action="/admin/skills/upgrade">${csrfField}<input type="hidden" name="skillId" value="${escapeHtml(skill.skillId)}"><input name="version" placeholder="${escapeHtml(text.pinPlaceholder)}" maxlength="100" size="8"><button type="submit" name="approve" value="propose">${escapeHtml(text.propose)}</button></form>`
      : `<form method="post" action="/admin/skills/upgrade">${csrfField}<input type="hidden" name="skillId" value="${escapeHtml(skill.skillId)}"><button type="submit" name="approve" value="approve">${escapeHtml(text.approve)}</button><button type="submit" name="approve" value="reject">${escapeHtml(text.reject)}</button></form>`) +
    `</td></tr>`;
}

function entitlementRow(copy: UiCopy, entitlement: { entitlementId: string; principalId: string; skillId: string; version: string | null; quota: number; consumed: number; reserved: number; expiresAt: number | null; state: string }, csrf: string): string {
  const text = copy.SKILLS_ADMIN;
  const expires = entitlement.expiresAt === null ? text.never : new Date(entitlement.expiresAt * 1000).toISOString().slice(0, 10);
  const revoke = entitlement.state === 'active'
    ? `<form method="post" action="/admin/skills/entitlements/revoke"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="entitlementId" value="${escapeHtml(entitlement.entitlementId)}"><button type="submit" class="danger">${escapeHtml(text.revoke)}</button></form>`
    : '';
  return `<tr><td><code>${escapeHtml(entitlement.entitlementId)}</code></td><td>${escapeHtml(entitlement.principalId)}</td>` +
    `<td>${escapeHtml(entitlement.skillId)} <span class="muted">${escapeHtml(entitlement.version ?? text.noVersion)}</span></td>` +
    `<td>${entitlement.quota}</td><td>${entitlement.consumed} / ${entitlement.reserved}</td><td>${escapeHtml(expires)}</td><td>${escapeHtml(entitlement.state)}</td><td>${revoke}</td></tr>`;
}

export async function skillsPage(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { 'Content-Type': 'application/json', Allow: 'GET' },
    });
  }
  const session = await getSession(request, env);
  if (!session) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }
  const copy = getUiCopy(request), locale = getUiLocale(request), text = copy.SKILLS_ADMIN;
  const skills = await readSkillCatalog(env);
  const entitlements = await readEntitlements(env);
  const skillOptions = [...new Set(skills.map(skill => skill.skillId))].map(id => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('');
  const registration = [
    ['skillId', text.skillId], ['version', text.version], ['provider', text.provider],
    ['capabilityType', text.capabilityType], ['description', text.description],
  ].map(([name, label]) => `<label>${escapeHtml(label)}<input name="${name}" maxlength="200" required></label>`).join('');
  const locations = ['cloudflare', 'private-node', 'local-device'].map(location =>
    `<label class="policy-option"><input type="checkbox" name="executionLocations" value="${location}"> ${location}</label>`).join('');
  const body = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${escapeHtml(text.title)} · MCP Hub</title><link rel="stylesheet" href="/admin/app.css"></head><body><main class="admin-shell">` +
    `<nav class="breadcrumbs"><a href="/admin">${escapeHtml(text.backToAdmin)}</a> / <span>${escapeHtml(text.title)}</span></nav>` +
    `<div class="section-heading"><h2>${escapeHtml(text.title)}</h2><p>${escapeHtml(text.intro)}</p></div>` +
    `<section class="panel"><h2>${escapeHtml(text.registerTitle)}</h2><p>${escapeHtml(text.registerHint)}</p>` +
    `<form method="post" action="/admin/skills/register">${csrfInput(session)}${registration}` +
    `<fieldset><legend>${escapeHtml(text.executionLocations)}</legend>${locations}</fieldset>` +
    `<label>${escapeHtml(text.dataClassification)}<select name="dataClassification"><option>L1</option><option>L2</option><option>L3</option><option>L4</option></select></label>` +
    `<label>${escapeHtml(text.availabilityClass)}<select name="availabilityClass"><option>A1</option><option>A2</option><option>A3</option><option>A4</option></select></label>` +
    `<button type="submit">${escapeHtml(text.register)}</button></form></section>` +
    `<section class="panel"><h2>${escapeHtml(text.skillsTitle)}</h2><div class="table-wrap"><table><thead><tr><th>Skill</th><th>${escapeHtml(text.version)}</th><th>L/A</th><th>${escapeHtml(text.state)}</th><th>Pin / Upgrade</th><th>Actions</th></tr></thead><tbody>` +
    (skills.map(skill => skillRow(copy, skill, session.csrf)).join('') || `<tr><td colspan="6">${escapeHtml(text.skillsEmpty)}</td></tr>`) +
    `</tbody></table></div></section>` +
    `<section class="panel"><h2>${escapeHtml(text.grantTitle)}</h2><p>${escapeHtml(text.grantHint)}</p>` +
    `<form method="post" action="/admin/skills/entitlements">${csrfInput(session)}` +
    `<label>${escapeHtml(text.principal)}<input name="principalId" maxlength="200" required></label>` +
    `<label>Skill<select name="skillId" required>${skillOptions}</select></label>` +
    `<label>${escapeHtml(text.version)}<input name="version" maxlength="100"></label>` +
    `<label>${escapeHtml(text.quotaLabel)}<input name="quota" type="number" min="1" max="1000000" required></label>` +
    `<label>${escapeHtml(text.expiresLabel)}<input name="expiresAt" type="date"></label>` +
    `<button type="submit">${escapeHtml(text.grant)}</button></form></section>` +
    `<section class="panel"><h2>${escapeHtml(text.entitlementsTitle)}</h2><div class="table-wrap"><table><thead><tr><th>ID</th><th>${escapeHtml(text.principal)}</th><th>Skill</th><th>${escapeHtml(text.quota)}</th><th>${escapeHtml(text.consumedReserved)}</th><th>${escapeHtml(text.expires)}</th><th>${escapeHtml(text.state)}</th><th>Actions</th></tr></thead><tbody>` +
    (entitlements.map(entitlement => entitlementRow(copy, entitlement, session.csrf)).join('') || `<tr><td colspan="8">${escapeHtml(text.entitlementsEmpty)}</td></tr>`) +
    `</tbody></table></div></section></main></body></html>`;
  return html(body, 200, { 'Cache-Control': 'no-store' });
}

async function guard(request: Request, env: Env): Promise<{ session: AdminSession; data: FormData } | Response> {
  const session = await getSession(request, env);
  if (!session) return json({ error: 'Unauthorized' }, 401);
  if (!originOk(request)) return json({ error: 'Forbidden' }, 403);
  let data: FormData;
  try { data = await request.formData(); } catch { return json({ error: 'Invalid request' }, 400); }
  if (!(await equals(field(data.get('csrf'), 200), session.csrf))) return json({ error: 'Forbidden' }, 403);
  return { session, data };
}

const redirect = (): Response => new Response(null, { status: 303, headers: { Location: '/admin/skills', 'Cache-Control': 'no-store' } });

export async function skillsAction(request: Request, env: Env, path: string): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const guarded = await guard(request, env);
  if (guarded instanceof Response) return guarded;
  const { data } = guarded;
  try {
    if (path === '/admin/skills/register') {
      await registerSkill(env, {
        skillId: field(data.get('skillId'), 200), version: field(data.get('version'), 100),
        provider: field(data.get('provider'), 200), capabilityType: field(data.get('capabilityType'), 200),
        description: field(data.get('description'), MAX_FIELD), dataClassification: field(data.get('dataClassification'), 10),
        availabilityClass: field(data.get('availabilityClass'), 10),
        executionLocations: data.getAll('executionLocations').map(item => field(item, 40)).filter(Boolean),
      });
      return redirect();
    }
    if (path === '/admin/skills/transition') {
      const action = field(data.get('action'), 20);
      if (!['enable', 'disable', 'retire'].includes(action)) return json({ error: 'Invalid action' }, 400);
      await transitionSkill(env, { skillId: field(data.get('skillId'), 200), version: field(data.get('version'), 100), action: action as 'enable' | 'disable' | 'retire' });
      return redirect();
    }
    if (path === '/admin/skills/pin') {
      await pinSkill(env, { skillId: field(data.get('skillId'), 200), version: field(data.get('version'), 100) });
      return redirect();
    }
    if (path === '/admin/skills/unpin') {
      if (!(await unpinSkill(env, field(data.get('skillId'), 200)))) return json({ error: 'No pin' }, 404);
      return redirect();
    }
    if (path === '/admin/skills/upgrade') {
      const skillId = field(data.get('skillId'), 200), approve = field(data.get('approve'), 20);
      if (approve === 'propose') await proposeUpgrade(env, { skillId, version: field(data.get('version'), 100) });
      else if (approve === 'approve' || approve === 'reject') await resolveUpgrade(env, { skillId, approve: approve === 'approve' });
      else return json({ error: 'Invalid action' }, 400);
      return redirect();
    }
    if (path === '/admin/skills/entitlements') {
      const quota = Number(field(data.get('quota'), 20));
      if (!Number.isSafeInteger(quota) || quota < 1) return json({ error: 'Invalid quota' }, 400);
      const expires = field(data.get('expiresAt'), 40);
      const expiresAt = expires ? Math.floor(Date.parse(expires + 'T00:00:00Z') / 1000) : null;
      if (expiresAt !== null && !Number.isSafeInteger(expiresAt)) return json({ error: 'Invalid expiry' }, 400);
      const version = field(data.get('version'), 100);
      await grantEntitlement(env, {
        principalId: field(data.get('principalId'), 200), skillId: field(data.get('skillId'), 200),
        version: version || null, quota, expiresAt,
      });
      return redirect();
    }
    if (path === '/admin/skills/entitlements/revoke') {
      if (!(await revokeEntitlement(env, field(data.get('entitlementId'), 200)))) return json({ error: 'Unknown entitlement' }, 404);
      return redirect();
    }
    return json({ error: 'Not found' }, 404);
  } catch (error) {
    // Domain errors are stable codes (invalid_*, unknown_*); never echo raw input.
    const message = error instanceof Error ? error.message.slice(0, 120) : 'invalid_request';
    return json({ error: message }, 400);
  }
}
