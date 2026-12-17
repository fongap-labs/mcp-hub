#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { environmentFingerprint, runScenario } from '../core/runner.ts';
import { loadFixtureScenarios } from '../fixtures/loader.ts';
import { fixtureHandlers } from '../fixtures/tools.ts';
import { createDirectAdapter } from '../adapters/direct.ts';
import { aggregateRuns } from '../metrics/collector.ts';
import { compareBaseline, createBaselineRecord, type BaselineRecord } from '../comparison/compare.ts';
import { REPORT_FORMATS, renderReport, type ReportFormat } from '../reports/index.ts';
import { ReplayStore, type RecordedExchange } from '../mock/recorder.ts';
import type { RunResult } from '../core/types.ts';

const FIXTURES = fileURLToPath(new URL('../fixtures/scenarios', import.meta.url));

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

const USAGE = 'usage: benchmark <doctor|list|run|compare|baseline|replay|report> [--flags]';

function parseArgs(argv: string[]): { command: string; flags: Record<string, string | boolean> } {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (!token.startsWith('--')) throw new Error('unexpected_argument:' + token);
    const key = token.slice(2);
    const next = rest[index + 1];
    if (next === undefined || next.startsWith('--')) flags[key] = true;
    else { flags[key] = next; index += 1; }
  }
  return { command, flags };
}

function stringFlag(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const value = flags[key];
  return typeof value === 'string' ? value : fallback;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(resolve(file), 'utf8'));
}

export async function main(argv: string[], io: CliIo): Promise<number> {
  let parsed: { command: string; flags: Record<string, string | boolean> };
  try { parsed = parseArgs(argv); } catch (error) {
    io.stderr(error instanceof Error ? error.message : 'invalid_arguments');
    return 2;
  }
  const { command, flags } = parsed;
  try {
    if (command === 'doctor') {
      io.stdout('environment: ' + environmentFingerprint());
      io.stdout('adapters: direct,cli,http,mcp');
      io.stdout('fixtures: ' + loadFixtureScenarios(FIXTURES).length);
      io.stdout('reports: ' + REPORT_FORMATS.join(','));
      return 0;
    }
    if (command === 'list') {
      for (const scenario of loadFixtureScenarios(FIXTURES)) io.stdout(`${scenario.id}\t${scenario.category}\t${scenario.version}`);
      return 0;
    }
    if (command === 'run') {
      const wanted = stringFlag(flags, 'scenario', 'all')!;
      const scenarios = loadFixtureScenarios(FIXTURES).filter(scenario => wanted === 'all' || scenario.id === wanted);
      if (scenarios.length === 0) { io.stderr('unknown_scenario:' + wanted); return 2; }
      const results = [];
      for (const scenario of scenarios) {
        if (scenario.requirements.length > 0) {
          io.stdout(`${scenario.id}\tBlocked\trequires ${scenario.requirements.join(',')}`);
          continue;
        }
        const result = await runScenario(scenario, createDirectAdapter({ handlers: fixtureHandlers }));
        results.push(result);
        io.stdout(`${scenario.id}\t${result.status}\trepeats=${result.repeats}`);
      }
      const out = stringFlag(flags, 'out');
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'results.json'), JSON.stringify({ schemaVersion: 1, results }, null, 2));
        writeFileSync(join(out, 'report.md'), renderReport(results, 'markdown'));
        io.stdout('wrote ' + out);
      }
      return results.every(result => result.status === 'Passed') ? 0 : 1;
    }
    if (command === 'report') {
      const resultsFile = stringFlag(flags, 'results');
      if (!resultsFile) { io.stderr('--results is required'); return 2; }
      const format = stringFlag(flags, 'format', 'markdown') as ReportFormat;
      if (!REPORT_FORMATS.includes(format)) { io.stderr('unknown_format:' + format); return 2; }
      const stored = readJson(resultsFile) as { results?: RunResult[] };
      const rendered = renderReport(stored.results ?? [], format);
      const out = stringFlag(flags, 'out');
      if (out) { writeFileSync(resolve(out), rendered); io.stdout('wrote ' + out); }
      else io.stdout(rendered);
      return 0;
    }
    if (command === 'baseline') {
      const resultsFile = stringFlag(flags, 'results');
      const out = stringFlag(flags, 'out');
      if (!resultsFile || !out) { io.stderr('--results and --out are required'); return 2; }
      const stored = readJson(resultsFile) as { results?: RunResult[] };
      const records = (stored.results ?? []).map(result => {
        const metrics = aggregateRuns([result]).scenarios[0]!;
        return createBaselineRecord(result, metrics, 'direct');
      });
      writeFileSync(resolve(out), JSON.stringify({ schemaVersion: 1, records }, null, 2));
      io.stdout('wrote ' + out);
      return 0;
    }
    if (command === 'compare') {
      const baselineFile = stringFlag(flags, 'baseline');
      const candidateFile = stringFlag(flags, 'candidate');
      if (!baselineFile || !candidateFile) { io.stderr('--baseline and --candidate are required'); return 2; }
      const baselineRecords = (readJson(baselineFile) as { records?: BaselineRecord[] }).records ?? [];
      const candidateRecords = (readJson(candidateFile) as { records?: BaselineRecord[] }).records ?? [];
      let code = 0;
      for (const candidate of candidateRecords) {
        const base = baselineRecords.find(record => record.scenarioId === candidate.scenarioId);
        if (!base) { io.stdout(`${candidate.scenarioId}\tIncomparable\tno baseline`); continue; }
        const report = compareBaseline(candidate, base);
        io.stdout(`${candidate.scenarioId}\tfunctional=${report.functional}\tperformance=${report.performance}\t${report.reasons.join(',')}`);
        if (report.functional === 'Regressed' || report.performance === 'Regressed') code = 1;
      }
      return code;
    }
    if (command === 'ci') {
      const profile = stringFlag(flags, 'profile', 'pr')!;
      const profiles: Record<string, readonly string[]> = {
        pr: ['core', 'regression'],
        merge: ['core', 'regression', 'frontier', 'private'],
        stable: ['core', 'regression', 'frontier', 'private'],
        beta: ['core', 'regression', 'frontier', 'private'],
      };
      const categories = profiles[profile];
      if (!categories) { io.stderr('unknown_profile:' + profile); return 2; }
      const out = stringFlag(flags, 'out');
      if (!out) { io.stderr('--out is required'); return 2; }
      const results: RunResult[] = [];
      for (const scenario of loadFixtureScenarios(FIXTURES).filter(entry => categories.includes(entry.category))) {
        if (scenario.requirements.length > 0) { io.stdout(`${scenario.id}\tBlocked\trequires ${scenario.requirements.join(',')}`); continue; }
        results.push(await runScenario(scenario, createDirectAdapter({ handlers: fixtureHandlers })));
      }
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'results.json'), JSON.stringify({ schemaVersion: 1, profile, results }, null, 2));
      writeFileSync(join(out, 'junit.xml'), renderReport(results, 'junit'));
      writeFileSync(join(out, 'report.md'), renderReport(results, 'markdown'));
      const passed = results.filter(result => result.status === 'Passed').length;
      io.stdout(`profile=${profile} scenarios=${results.length} passed=${passed} out=${out}`);
      return results.every(result => result.status === 'Passed') ? 0 : 1;
    }
    if (command === 'replay') {
      const file = stringFlag(flags, 'file');
      if (!file) { io.stderr('--file is required'); return 2; }
      const replay = readJson(file) as { exchanges?: readonly RecordedExchange[] };
      const exchanges = replay.exchanges ?? [];
      const store = new ReplayStore({ exchanges }, { strictOrdering: true });
      let matched = 0;
      for (const exchange of exchanges) if (store.next(exchange.protocol, exchange.request)) matched += 1;
      io.stdout(`exchanges=${exchanges.length} matched=${matched}`);
      return matched === exchanges.length ? 0 : 1;
    }
    io.stdout(USAGE);
    return command === 'help' ? 0 : 2;
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : 'benchmark_failed');
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const code = await main(process.argv.slice(2), {
    stdout: line => console.log(line),
    stderr: line => console.error(line),
  });
  process.exitCode = code;
}
