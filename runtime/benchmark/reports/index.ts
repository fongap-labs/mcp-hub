import type { RepeatResult, RunResult } from '../core/types.ts';
import { summarizeSamples } from '../metrics/index.ts';
import { renderHtmlReport } from './html.ts';

export type ReportFormat = 'json' | 'junit' | 'csv' | 'markdown' | 'html';

export const REPORT_FORMATS: readonly ReportFormat[] = Object.freeze(['json', 'junit', 'csv', 'markdown', 'html']);

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function csvField(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** Renders stored results only: never re-runs or invents measurements. */
export function renderReport(results: readonly RunResult[], format: ReportFormat): string {
  if (!Array.isArray(results)) throw new TypeError('invalid_results');
  if (format === 'json') return JSON.stringify({ schemaVersion: 1, results }, null, 2);
  if (format === 'html') return renderHtmlReport({ results });
  if (format === 'csv') {
    const rows = ['scenarioId,repeat,status,durationMs,error'];
    for (const result of results) {
      if (result.results.length === 0) rows.push([result.scenarioId, '', result.status, '', csvField(result.status)].join(','));
      for (const repeat of result.results) {
        rows.push([result.scenarioId, repeat.repeat, repeat.status, repeat.durationMs, csvField(repeat.error ?? '')].join(','));
      }
    }
    return rows.join('\n');
  }
  if (format === 'junit') {
    const repeats = results.flatMap(result => result.results.map((repeat: RepeatResult) => ({ scenarioId: result.scenarioId, repeat })));
    const failures = repeats.filter(entry => entry.repeat.status !== 'Passed').length;
    const cases = repeats.map(({ scenarioId, repeat }) => {
      const failure = repeat.status === 'Passed'
        ? ''
        : `\n      <failure message="${escapeXml(repeat.error ?? repeat.status)}"/>`;
      return `    <testcase classname="${escapeXml(scenarioId)}" name="repeat-${repeat.repeat}" time="${(repeat.durationMs / 1000).toFixed(3)}">${failure}${failure ? '\n    ' : ''}</testcase>`;
    });
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<testsuites>',
      `  <testsuite name="mcp-hub-benchmark" tests="${repeats.length}" failures="${failures}">`,
      ...cases,
      '  </testsuite>',
      '</testsuites>',
    ].join('\n');
  }
  const lines = ['# Benchmark report', '', '| Scenario | Status | Repeats | p95 (ms) |', '|---|---|---|---|'];
  for (const result of results) {
    const durations = summarizeSamples(result.results.map((repeat: RepeatResult) => repeat.durationMs));
    lines.push(`| ${result.scenarioId} | ${result.status} | ${result.repeats} | ${durations === null ? 'unavailable' : durations.p95} |`);
  }
  return lines.join('\n');
}
