import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function sourceFiles(directory = SRC) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

function importsOf(file) {
  const text = readFileSync(file, 'utf8');
  const from = [...text.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1]);
  const dynamic = [...text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
  return [...from, ...dynamic].filter(specifier => specifier.startsWith('.')).map(specifier => {
    const resolved = normalize(join(dirname(file), specifier));
    return relative(SRC, resolved).replace(/\\/g, '/').replace(/\.ts$/, '');
  });
}

const files = sourceFiles();
const graph = new Map(files.map(file => [relative(SRC, file).replace(/\\/g, '/').replace(/\.ts$/, ''), importsOf(file)]));
const area = name => name.includes('/') ? name.split('/')[0] : 'root';

test('core never depends on adapters, connectors, gateway, services or control', () => {
  const violations = [];
  for (const [name, imports] of graph) {
    if (area(name) !== 'core') continue;
    for (const dependency of imports) {
      if (area(dependency) !== 'core' && area(dependency) !== 'root') violations.push(`${name} -> ${dependency}`);
    }
  }
  // Root-level modules are platform-neutral contracts (types/util); no
  // deployment or application layer may be imported by core.
  assert.deepEqual(violations, []);
});

test('adapters never depend on connectors, gateway, services or control', () => {
  const violations = [];
  for (const [name, imports] of graph) {
    if (area(name) !== 'adapters') continue;
    for (const dependency of imports) {
      if (['connectors', 'gateway', 'services', 'control'].includes(area(dependency))) violations.push(`${name} -> ${dependency}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('connectors never import the protocol router or the application entry', () => {
  const violations = [];
  for (const [name, imports] of graph) {
    if (area(name) !== 'connectors') continue;
    for (const dependency of imports) {
      if (dependency === 'gateway/router' || dependency === 'app' || dependency === 'index') violations.push(`${name} -> ${dependency}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('the application entry is only assembled by index', () => {
  const importers = [...graph].filter(([, imports]) => imports.includes('app')).map(([name]) => name);
  assert.deepEqual(importers, ['index']);
});

test('the Worker never imports code outside src', () => {
  const escapes = [];
  for (const [name, imports] of graph) {
    for (const dependency of imports) if (dependency.startsWith('..')) escapes.push(name + ' -> ' + dependency);
  }
  // The Worker runs on Cloudflare Workers: Node-only runtime or benchmark
  // modules must never enter its import graph.
  assert.deepEqual(escapes, []);
});

test('the source import graph is acyclic', () => {
  const visiting = new Set(), visited = new Set(), cycles = [];
  const visit = (name, trail) => {
    if (visited.has(name)) return;
    if (visiting.has(name)) { cycles.push([...trail, name].join(' -> ')); return; }
    visiting.add(name);
    for (const dependency of graph.get(name) ?? []) {
      if (graph.has(dependency)) visit(dependency, [...trail, name]);
    }
    visiting.delete(name);
    visited.add(name);
  };
  for (const name of graph.keys()) visit(name, []);
  assert.deepEqual(cycles, []);
});
