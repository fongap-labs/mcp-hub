// Independent multi-connection mark. It does not reproduce any GitHub logo.
export const BRAND_NAME = 'MCP Hub';
export const BRAND_SOURCE = 'Fongap Labs';
export const BRAND_VERSION = 'v0.1.0';
// The rounded brand master uses a 100-unit canvas; retain the existing 64-unit icon contract.
export const BRAND_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true">
  <g transform="scale(0.64)">
  <title>MCP Hub — Flowweave</title>
  <rect width="100" height="100" rx="22" fill="#286F78"/>
  <g fill="#FFFFFF" transform="translate(50 50) scale(0.96) translate(-50 -50)">
    <path d="M24 16 C16 16 13 25 20 36 C28 49 42 49 55 60 C66 69 65 84 76 84 C84 84 87 75 80 64 C72 51 58 51 45 40 C34 31 35 16 24 16Z"/>
    <path d="M77 16 C68 15 67 24 60 31 C54 37 58 43 65 41 C76 37 87 24 84 20 C83 17 80 16 77 16Z"/>
    <path d="M77 16 C68 15 67 24 60 31 C54 37 58 43 65 41 C76 37 87 24 84 20 C83 17 80 16 77 16Z" transform="rotate(180 50 50)"/>
  </g>
  </g>
</svg>`;
export const BRAND_HEAD = '<link rel="icon" href="/brand/icon.svg" type="image/svg+xml">';
export function renderBrandHeader(note: string): string {
  return `<div class="brand"><div class="brand-icon" aria-hidden="true">${BRAND_ICON}</div><div><h1>${BRAND_NAME}</h1><p class="brand-subtitle">${note} <span class="version">${BRAND_VERSION}</span></p></div></div>`;
}
