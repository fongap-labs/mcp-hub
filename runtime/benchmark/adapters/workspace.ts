import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Shared isolated-workspace helpers for benchmark adapters. */

export function safeRelativePath(path: string): boolean {
  return typeof path === 'string' && path.length > 0 && path.length <= 400 && !path.startsWith('/') &&
    !path.includes('\\') && path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

export function createWorkspace(prefix = 'mcp-benchmark-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeFixture(root: string, path: string, content: string): void {
  if (!safeRelativePath(path)) throw new TypeError('unsafe_fixture_path');
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

export function collectWorkspaceFiles(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      const relative = prefix === '' ? entry : prefix + '/' + entry;
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full, relative);
      else if (stat.isFile()) files[relative] = readFileSync(full, 'utf8');
    }
  };
  walk(root, '');
  return files;
}

export function removeWorkspace(root: string): void {
  if (root) rmSync(root, { recursive: true, force: true });
}
