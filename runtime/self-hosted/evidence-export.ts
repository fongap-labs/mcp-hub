/**
 * Evidence export for a self-hosted deployment: version, build, environment,
 * redacted configuration, recent changes and test results in one stable JSON
 * document. Secrets are redacted by key name and never copied into the bundle.
 */

const SECRET_KEY = /(API_KEY|ACCESS_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PRIVATE_KEY|(^|_)KEY($|_))/i;
const COMMIT = /^[0-9a-f]{7,40}$/;

export interface ChangeEntry { commit: string; subject: string }
export interface TestEvidence { name: string; status: string }

export interface EvidenceInput {
  version: string;
  build?: string | null;
  environment: string;
  env: Record<string, string | undefined>;
  changes?: readonly ChangeEntry[];
  tests?: readonly TestEvidence[];
  now?: number;
}

export interface EvidenceBundle {
  schemaVersion: 1;
  generatedAt: number;
  version: string;
  build: string | null;
  environment: string;
  config: Record<string, string>;
  changes: ChangeEntry[];
  tests: TestEvidence[];
}

/** Sorted, bounded and redacted: secret-bearing keys keep their name only. */
export function redactConfig(env: Record<string, string | undefined>): Record<string, string> {
  if (!env || typeof env !== 'object') throw new TypeError('invalid_env');
  const output: Record<string, string> = {};
  for (const key of Object.keys(env).sort()) {
    const value = env[key];
    if (value === undefined) continue;
    output[key] = SECRET_KEY.test(key) ? '[REDACTED]' : String(value).slice(0, 200);
  }
  return output;
}

export function collectEvidence(input: EvidenceInput): EvidenceBundle {
  if (!input || typeof input.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/.test(input.version)) {
    throw new TypeError('invalid_version');
  }
  if (typeof input.environment !== 'string' || !input.environment) throw new TypeError('invalid_environment');
  if (input.build !== undefined && input.build !== null && (typeof input.build !== 'string' || input.build.length > 64)) {
    throw new TypeError('invalid_build');
  }
  const changes = (input.changes ?? []).slice(0, 50).map(change => {
    if (!change || typeof change.commit !== 'string' || !COMMIT.test(change.commit) || typeof change.subject !== 'string') {
      throw new TypeError('invalid_change');
    }
    return { commit: change.commit, subject: change.subject.slice(0, 200) };
  });
  const tests = (input.tests ?? []).slice(0, 500).map(entry => {
    if (!entry || typeof entry.name !== 'string' || !entry.name || typeof entry.status !== 'string') {
      throw new TypeError('invalid_test');
    }
    return { name: entry.name.slice(0, 200), status: entry.status.slice(0, 40) };
  });
  return {
    schemaVersion: 1,
    generatedAt: input.now ?? Date.now(),
    version: input.version,
    build: input.build ?? null,
    environment: input.environment,
    config: redactConfig(input.env),
    changes,
    tests,
  };
}

export function serializeEvidence(bundle: EvidenceBundle): string {
  return JSON.stringify(bundle, null, 2) + '\n';
}
