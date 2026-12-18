import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

/**
 * Documentation architecture guard: relative links must resolve and every
 * Markdown file under docs/ must be registered in the single index.
 */

const ROOT = process.cwd();
const SKIP = new Set(['node_modules', 'dist', '.wrangler', '.git']);
const toPosix = path => path.split(sep).join('/');

function markdownFiles(directory, found = []) {
  for (const entry of readdirSync(directory)) {
    if (SKIP.has(entry)) continue;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) markdownFiles(full, found);
    else if (entry.endsWith('.md')) found.push(full);
  }
  return found;
}

const files = markdownFiles(ROOT);

test('every relative Markdown link resolves', () => {
  const broken = [];
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const path = target.split('#')[0];
      if (!path) continue;
      try { statSync(resolve(dirname(file), decodeURIComponent(path))); }
      catch { broken.push(toPosix(relative(ROOT, file)) + ' -> ' + target); }
    }
  }
  assert.deepEqual(broken, []);
});

test('every Markdown file under docs/ is registered in the index', () => {
  const index = readFileSync(join(ROOT, 'docs', 'README.md'), 'utf8');
  const linked = new Set([...index.matchAll(/\]\(([^)\s]+)\)/g)].map(match => match[1].split('#')[0]));
  const docs = files
    .map(file => toPosix(relative(ROOT, file)))
    .filter(path => path.startsWith('docs/') && path !== 'docs/README.md')
    .map(path => path.slice('docs/'.length));
  const missing = docs.filter(path => !linked.has(path));
  assert.deepEqual(missing, []);
});
