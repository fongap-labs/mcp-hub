import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../runtime/benchmark/cli/bin.ts';
import { renderReport } from '../runtime/benchmark/reports/index.ts';
import { renderHtmlReport } from '../runtime/benchmark/reports/html.ts';

const capture = async argv => {
  const lines = [], errors = [];
  const code = await main(argv, { stdout: line => lines.push(line), stderr: line => errors.push(line) });
  return { code, output: lines.join('\n'), errors: errors.join('\n') };
};

const sampleRun = {
  scenarioId: 'core.mean', scenarioVersion: '1.0.0', category: 'core', mode: 'direct', repeats: 2, status: 'Passed',
  results: [
    { repeat: 1, status: 'Passed', durationMs: 10, verdicts: [] },
    { repeat: 2, status: 'Passed', durationMs: 20, verdicts: [] },
  ],
  environment: 'node-v26.13.0 win32-x64', startedAt: 0, finishedAt: 30,
};

test('reports render stored results in every format', () => {
  const json = JSON.parse(renderReport([sampleRun], 'json'));
  assert.equal(json.results[0].scenarioId, 'core.mean');
  const csv = renderReport([sampleRun], 'csv');
  assert.ok(csv.startsWith('scenarioId,repeat,status,durationMs,error'));
  assert.equal(csv.split('\n').length, 3);
  const junit = renderReport([{
    ...sampleRun,
    results: [{ ...sampleRun.results[0], status: 'Failed', error: 'boom <&>' }],
  }], 'junit');
  assert.ok(junit.includes('failures="1"'));
  assert.ok(junit.includes('boom &lt;&amp;&gt;'), 'XML is escaped');
  const markdown = renderReport([sampleRun], 'markdown');
  assert.ok(markdown.includes('| core.mean | Passed | 2 | 20 |'));
  assert.ok(renderReport([{ ...sampleRun, results: [] }], 'markdown').includes('unavailable'));
  const html = renderReport([sampleRun], 'html');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('aria-label="capability radar"'));
  assert.ok(!html.includes('<script'), 'No scripts in the report');
  assert.ok(!html.includes('http://') && !html.includes('https://'), 'No external requests in the report');
  const rich = renderHtmlReport({
    results: [sampleRun],
    agents: [{ name: 'delta', dimensions: { core: 90, regression: null } }],
    history: [{ label: 'run-1', passRate: 0.5 }, { label: 'run-2', passRate: 0.75 }],
    comparisons: [{ scenarioId: 'core.mean', functional: 'Regressed', performance: 'Unchanged' }],
  });
  for (const section of ['多 Agent 对照', '历史趋势', '改进与退化', '失败原因', '覆盖与缺失证据']) {
    assert.ok(rich.includes(section), section);
  }
  assert.ok(!rich.includes('<script'));
});

test('CLI doctor and list describe the environment and suites', async () => {
  const doctor = await capture(['doctor']);
  assert.equal(doctor.code, 0);
  assert.match(doctor.output, /environment: node-v/);
  assert.match(doctor.output, /reports: json,junit,csv,markdown/);
  const list = await capture(['list']);
  assert.equal(list.code, 0);
  assert.ok(list.output.includes('core.mean'));
  assert.ok(list.output.includes('private.node-required'));
  assert.equal((await capture(['frobnicate'])).code, 2);
});

test('CLI run writes results and reports; baseline and compare detect regressions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'benchmark-cli-'));
  try {
    const run = await capture(['run', '--scenario', 'core.mean', '--out', dir]);
    assert.equal(run.code, 0, run.errors);
    const resultsFile = join(dir, 'results.json');
    const stored = JSON.parse(readFileSync(resultsFile, 'utf8'));
    assert.equal(stored.results.length, 1);
    assert.equal(stored.results[0].status, 'Passed');
    assert.ok(readFileSync(join(dir, 'report.md'), 'utf8').includes('core.mean'));

    const report = await capture(['report', '--results', resultsFile, '--format', 'junit', '--out', join(dir, 'junit.xml')]);
    assert.equal(report.code, 0);
    assert.ok(readFileSync(join(dir, 'junit.xml'), 'utf8').includes('<testsuite'));

    const baselineFile = join(dir, 'baseline.json');
    assert.equal((await capture(['baseline', '--results', resultsFile, '--out', baselineFile])).code, 0);
    const baselineData = JSON.parse(readFileSync(baselineFile, 'utf8'));
    const candidateFile = join(dir, 'candidate.json');
    writeFileSync(candidateFile, JSON.stringify({
      ...baselineData,
      records: baselineData.records.map(record => ({ ...record, metrics: { ...record.metrics, passRate: 0 } })),
    }));
    const compare = await capture(['compare', '--baseline', baselineFile, '--candidate', candidateFile]);
    assert.equal(compare.code, 1, 'A functional regression exits non-zero');
    assert.match(compare.output, /functional=Regressed/);

    const replayFile = join(dir, 'replay.json');
    writeFileSync(replayFile, JSON.stringify({
      schemaVersion: 1, simulated: true,
      exchanges: [{ protocol: 'openai-chat', request: { messages: [] }, responseEvents: ['data: {}\n\n'], status: 200 }],
    }));
    const replay = await capture(['replay', '--file', replayFile]);
    assert.equal(replay.code, 0);
    assert.match(replay.output, /exchanges=1 matched=1/);

    const blocked = await capture(['run', '--scenario', 'private.node-required']);
    assert.equal(blocked.code, 0);
    assert.match(blocked.output, /Blocked/);

    const ci = await capture(['ci', '--profile', 'pr', '--out', join(dir, 'ci')]);
    assert.equal(ci.code, 0, ci.errors);
    assert.match(ci.output, /profile=pr/);
    assert.ok(readFileSync(join(dir, 'ci', 'junit.xml'), 'utf8').includes('<testsuite'));
    assert.ok(readFileSync(join(dir, 'ci', 'results.json'), 'utf8').includes('"profile": "pr"'));
    assert.equal((await capture(['ci', '--profile', 'unknown', '--out', dir])).code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
