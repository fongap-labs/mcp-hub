import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESIGN_TOKENS, cssVariables } from '../src/ui/design-system.ts';
import { ADMIN_CSS } from '../src/admin-ui.ts';

test('design tokens are frozen, complete and exported as CSS variables', () => {
  assert.ok(Object.isFrozen(DESIGN_TOKENS));
  assert.ok(Object.isFrozen(DESIGN_TOKENS.color));
  const css = cssVariables();
  assert.ok(css.startsWith(':root{'));
  assert.ok(css.includes('--mcp-color-brand:#286F78'));
  assert.ok(css.includes('--mcp-color-danger:#b3261e'));
  assert.ok(css.includes('--mcp-breakpoint-admin:940px'));
});

test('the admin stylesheet consumes tokens instead of raw colors', () => {
  assert.ok(ADMIN_CSS.startsWith(cssVariables()));
  assert.equal(ADMIN_CSS.split('#286F78').length - 1, 1, 'The brand color appears only in the token block');
  assert.equal(ADMIN_CSS.split('#b3261e').length - 1, 1, 'The danger color appears only in the token block');
  assert.ok(ADMIN_CSS.includes('var(--mcp-brand)'));
});

test('both locales export the same non-empty keys', () => {
  const flatten = (value, prefix = '') => Object.entries(value).flatMap(([key, child]) =>
    child && typeof child === 'object' ? flatten(child, prefix + key + '.') : [[prefix + key, child]]);
  const zh = new Map(flatten(JSON.parse(readFileSync(new URL('../src/i18n/zh-CN.json', import.meta.url), 'utf8'))));
  const en = new Map(flatten(JSON.parse(readFileSync(new URL('../src/i18n/en-US.json', import.meta.url), 'utf8'))));
  assert.deepEqual([...en.keys()].sort(), [...zh.keys()].sort());
  for (const [key, value] of [...zh, ...en]) {
    assert.equal(typeof value, 'string', key);
    assert.ok(value.trim().length > 0, key);
  }
});
