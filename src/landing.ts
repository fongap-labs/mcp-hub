import type { UiCopy, UiLocale } from './ui-locale.ts';
import { getUiCopy, getUiLocale } from './ui-locale.ts';
import { escapeHtml, html } from './util.ts';
import { BRAND_HEAD, BRAND_ICON, BRAND_NAME, BRAND_SOURCE, BRAND_VERSION } from './brand.ts';
import { renderLanguageSwitcher } from './admin-render.ts';

/**
 * Public landing page. It is static by design: brand, purpose, entry points
 * and links only. It never reads the database, tools, clients, owners or
 * credentials, so a guest cannot learn anything about the deployment beyond
 * what the URL already reveals.
 */

const REPOSITORY_URL = 'https://github.com/fongap-labs/mcp-hub';
const DOCS_URL = REPOSITORY_URL + '/tree/main/docs';

export const LANDING_CSS = `:root{--brand:#286F78;--brand-soft:#60B4BF;--ink:#102a2e;--paper:#f5fbfa}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--paper);line-height:1.6}
main{width:min(920px,92vw);margin:0 auto;padding:8vh 0 6vh}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:.8rem;text-decoration:none;color:inherit}
.brand svg{width:44px;height:44px}
.brand strong{font-size:1.3rem;letter-spacing:.02em}
.eyebrow{color:var(--brand);font-weight:600;letter-spacing:.14em;text-transform:uppercase;font-size:.78rem;margin:4vh 0 .6rem}
h1{font-size:clamp(2rem,5vw,3.2rem);line-height:1.15;margin:0 0 1rem}
.lead{font-size:1.08rem;max-width:44rem;color:#31555a}
ul.features{list-style:none;padding:0;margin:2.4rem 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:.8rem}
ul.features li{background:#fff;border:1px solid #d7e8e6;border-radius:.7rem;padding:.9rem 1rem}
ul.features li::before{content:"";display:inline-block;width:.55rem;height:.55rem;border-radius:50%;background:var(--brand-soft);margin-right:.55rem;vertical-align:middle}
.links{display:flex;flex-wrap:wrap;gap:.8rem;margin:2rem 0}
.links a{display:inline-block;padding:.6rem 1.1rem;border-radius:.5rem;border:1px solid var(--brand);color:var(--brand);text-decoration:none;font-weight:600}
.links a.primary{background:var(--brand);color:#fff}
footer{margin-top:5vh;border-top:1px solid #d7e8e6;padding-top:1.2rem;color:#51757a;font-size:.9rem}
#language-switch{display:flex;gap:.4rem;align-items:center;margin:0}
#language-switch select,#language-switch button{font:inherit;padding:.3rem .5rem;border:1px solid #b9d6d3;border-radius:.35rem;background:#fff;color:inherit}
code{background:#e8f4f2;border-radius:.25rem;padding:.05rem .3rem}`;

export function renderLandingPage(copy: UiCopy, locale: UiLocale, origin: string): string {
  const text = copy.LANDING;
  const languageSwitcher = renderLanguageSwitcher(copy, locale, '/', escapeHtml);
  const endpoint = escapeHtml(origin + '/');
  const features = [text.featureDiscovery, text.featureSecurity, text.featureConnectors, text.featureDeployment]
    .map(feature => `<li>${escapeHtml(feature)}</li>`).join('');
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `${BRAND_HEAD}<title>${BRAND_NAME} · ${escapeHtml(text.tagline)}</title>` +
    `<meta name="description" content="${escapeHtml(text.intro)}">` +
    `<link rel="stylesheet" href="/brand/landing.css"></head><body><main>` +
    `<header><span class="brand">${BRAND_ICON}<strong>${BRAND_NAME}</strong></span>${languageSwitcher}</header>` +
    `<p class="eyebrow">${escapeHtml(text.eyebrow)}</p><h1>${escapeHtml(text.tagline)}</h1><p class="lead">${escapeHtml(text.intro)}</p>` +
    `<ul class="features">${features}</ul>` +
    `<p>${escapeHtml(text.endpointLabel)}: <code>${endpoint}</code></p>` +
    `<nav class="links"><a class="primary" href="/admin">${escapeHtml(text.adminLabel)}</a>` +
    `<a href="${DOCS_URL}" rel="noopener noreferrer">${escapeHtml(text.docsLabel)}</a></nav>` +
    `<footer>${escapeHtml(text.footer)} · ${BRAND_SOURCE} ${BRAND_VERSION}</footer>` +
    `</main></body></html>`;
}

/** Serves the landing page for browser navigations only; MCP requests keep their protocol path. */
export function landingPage(request: Request): Response {
  const origin = new URL(request.url).origin;
  return html(renderLandingPage(getUiCopy(request), getUiLocale(request), origin));
}
