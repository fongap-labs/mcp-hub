import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/generate-secrets.ts', import.meta.url));

test('generate-secrets creates protected local keys and refuses overwrite', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-secrets-'));
  try {
    const first = spawnSync(process.execPath, ['--experimental-strip-types', script], {
      cwd,
      encoding: 'utf8',
    });
    assert.equal(first.status, 0, first.stderr);
    const secrets = JSON.parse(readFileSync(join(cwd, '.secrets.json'), 'utf8'));
    assert.deepEqual(
      Object.keys(secrets).sort(),
      ['MCP_ADMIN_KEY', 'MCP_APPROVAL_KEY', 'MCP_COOKIE_KEY', 'MCP_INGEST_JWK', 'MCP_KEYRING_JSON', 'MCP_RUNTIME_KEY']
    );
    if (process.platform !== 'win32') {
      assert.equal(statSync(join(cwd, '.secrets.json')).mode & 0o777, 0o600);
      assert.equal(statSync(join(cwd, '.dev.vars')).mode & 0o777, 0o600);
    }
    assert.match(readFileSync(join(cwd, '.dev.vars'), 'utf8'), /MCP_ACTIVE_ID="v1"/);

    const before = readFileSync(join(cwd, '.secrets.json'), 'utf8');
    const second = spawnSync(process.execPath, ['--experimental-strip-types', script], {
      cwd,
      encoding: 'utf8',
    });
    assert.equal(second.status, 1);
    assert.match(second.stderr, /Refusing to overwrite/);
    assert.equal(readFileSync(join(cwd, '.secrets.json'), 'utf8'), before);
    rmSync(join(cwd, '.dev.vars'));
    const third = spawnSync(process.execPath, ['--experimental-strip-types', script], {
      cwd,
      encoding: 'utf8',
    });
    assert.equal(third.status, 1);
    assert.match(third.stderr, /Refusing to overwrite/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
