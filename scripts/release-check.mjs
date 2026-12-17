/* Release readiness: explicit versioning, allowed channels and central-only deployment.
   Run: node scripts/release-check.mjs */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALLOWED_CHANNELS = ['Stable', 'Beta'];
const VERSION = /^\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/;

/**
 * Validates release preconditions from repository state only:
 * - the version is explicit semver (never generated),
 * - no script bumps or publishes versions automatically,
 * - the source repository owns no deployment workflow (Action Worker deploys),
 * - only the Stable and Beta channels are declared.
 */
export function checkReleaseState({ packageJson, workflows = [], channels = [] }) {
  const issues = [];
  const version = packageJson?.version;
  if (typeof version !== 'string' || !VERSION.test(version)) issues.push('invalid_version');
  for (const [name, command] of Object.entries(packageJson?.scripts ?? {})) {
    if (/^(version|release|publish)$/.test(name) || /(npm|pnpm|yarn) version|changeset publish|semantic-release/.test(String(command))) {
      issues.push('automatic_versioning:' + name);
    }
  }
  for (const workflow of workflows) {
    if (/deploy/i.test(workflow)) issues.push('source_owned_deployment:' + workflow);
  }
  for (const channel of channels) {
    if (!ALLOWED_CHANNELS.includes(channel)) issues.push('unknown_channel:' + channel);
  }
  return { ok: issues.length === 0, version: typeof version === 'string' ? version : null, issues };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
  const workflows = readdirSync('.github/workflows');
  const result = checkReleaseState({ packageJson, workflows, channels: ALLOWED_CHANNELS });
  if (result.ok) console.log('release state ok: ' + result.version);
  else {
    for (const issue of result.issues) console.error(issue);
    process.exitCode = 1;
  }
}
