import type { RunResult } from '../core/types.ts';
import { passPowerK, percentile, summarizeSamples } from '../metrics/index.ts';

/** Self-contained HTML: inline SVG only, no scripts, no third-party requests. */

export interface HtmlAgentSummary { name: string; dimensions: Record<string, number | null> }
export interface HtmlComparison { scenarioId: string; functional: string; performance: string }
export interface HtmlReportInput {
  results: readonly RunResult[];
  agents?: readonly HtmlAgentSummary[];
  history?: ReadonlyArray<{ label: string; passRate: number }>;
  comparisons?: readonly HtmlComparison[];
}

const RADAR_AXES = ['core', 'regression', 'frontier', 'private', 'performance', 'reliability'] as const;
const RADAR_LABELS: Readonly<Record<string, string>> = Object.freeze({
  core: 'Core', regression: 'Regression', frontier: 'Frontier',
  private: 'Private', performance: 'Performance', reliability: 'Reliability',
});
const PERFORMANCE_TARGET_MS = 10;

function htmlEscape(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Six documented dimensions, all from stored results. Missing data is null
 *  (rendered as unavailable), never zero. */
export function capabilityDimensions(results: readonly RunResult[]): Record<string, number | null> {
  const rate = (subset: readonly RunResult[]): number | null => {
    const repeats = subset.flatMap(result => result.results);
    if (repeats.length === 0) return null;
    return Math.round((1000 * repeats.filter(repeat => repeat.status === 'Passed').length) / repeats.length) / 10;
  };
  const repeats = results.flatMap(result => result.results);
  const p95 = percentile(repeats.map(repeat => repeat.durationMs), 95);
  const performance = p95 === null ? null : Math.round(1000 * Math.min(1, PERFORMANCE_TARGET_MS / Math.max(p95, 0.001))) / 10;
  const consistency = results.flatMap(result => {
    if (result.results.length < 2) return [];
    return [passPowerK(result.results.filter(repeat => repeat.status === 'Passed').length, result.results.length, 2)];
  });
  return {
    core: rate(results.filter(result => result.category === 'core')),
    regression: rate(results.filter(result => result.category === 'regression')),
    frontier: rate(results.filter(result => result.category === 'frontier')),
    private: rate(results.filter(result => result.category === 'private')),
    performance,
    reliability: consistency.length === 0 ? null
      : Math.round((1000 * consistency.reduce((total, value) => total + value, 0)) / consistency.length) / 10,
  };
}

function radarSvg(dimensions: Record<string, number | null>): string {
  const size = 260, center = size / 2, radius = size / 2 - 40;
  const point = (index: number, value: number): [number, number] => {
    const angle = (Math.PI * 2 * index) / RADAR_AXES.length - Math.PI / 2;
    const length = radius * (value / 100);
    return [center + length * Math.cos(angle), center + length * Math.sin(angle)];
  };
  const rings = [25, 50, 75, 100].map(level =>
    `<polygon points="${RADAR_AXES.map((_, index) => point(index, level).map(value => value.toFixed(1)).join(',')).join(' ')}" class="ring"/>`,
  ).join('');
  const axes = RADAR_AXES.map((axis, index) => {
    const [x, y] = point(index, 100);
    const anchor = x < center - 5 ? 'end' : x > center + 5 ? 'start' : 'middle';
    return `<line x1="${center}" y1="${center}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="axis"/>` +
      `<text x="${x.toFixed(1)}" y="${(y + (y < center ? -6 : 14)).toFixed(1)}" text-anchor="${anchor}" class="label">${htmlEscape(RADAR_LABELS[axis])}</text>`;
  }).join('');
  const shape = RADAR_AXES.map((axis, index) => point(index, dimensions[axis] ?? 0).map(value => value.toFixed(1)).join(',')).join(' ');
  return `<svg viewBox="0 0 ${size} ${size}" role="img" aria-label="capability radar">${rings}${axes}<polygon points="${shape}" class="shape"/></svg>`;
}

function trendSvg(history: ReadonlyArray<{ label: string; passRate: number }>): string {
  const width = 320, height = 90, padding = 8;
  const points = history.map((entry, index) => {
    const x = padding + (index * (width - padding * 2)) / Math.max(1, history.length - 1);
    const y = height - padding - Math.max(0, Math.min(1, entry.passRate)) * (height - padding * 2);
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="pass rate trend"><polyline points="${points}" class="trend"/></svg>`;
}

export function renderHtmlReport({ results, agents = [], history = [], comparisons = [] }: HtmlReportInput): string {
  const dimensions = capabilityDimensions(results);
  const repeats = results.flatMap(result => result.results);
  const passed = repeats.filter(repeat => repeat.status === 'Passed').length;
  const p95 = percentile(repeats.map(repeat => repeat.durationMs), 95);
  const environments = [...new Set(results.map(result => result.environment))];
  const failures = results.flatMap(result => result.results
    .filter(repeat => repeat.status !== 'Passed')
    .map(repeat => ({ scenarioId: result.scenarioId, repeat: repeat.repeat, error: repeat.error ?? repeat.status })));
  const noEvidence = results.filter(result => result.results.length === 0)
    .map(result => result.scenarioId + ' (' + result.status + ')');
  const dimensionRows = RADAR_AXES.map(axis => {
    const value = dimensions[axis];
    return `<tr><th>${htmlEscape(RADAR_LABELS[axis])}</th><td>${value === null || value === undefined ? 'unavailable' : value}</td></tr>`;
  }).join('');
  const scenarioRows = results.map(result => {
    const durations = summarizeSamples(result.results.map(repeat => repeat.durationMs));
    return `<tr><td>${htmlEscape(result.scenarioId)}</td><td>${htmlEscape(result.category)}</td>` +
      `<td>${htmlEscape(result.status)}</td><td>${result.repeats}</td>` +
      `<td>${durations === null ? 'unavailable' : durations.p95}</td></tr>`;
  }).join('');
  const agentTable = agents.length === 0 ? '' :
    `<section><h2>多 Agent 对照</h2><table><thead><tr><th>Agent</th>${RADAR_AXES.map(axis => `<th>${htmlEscape(RADAR_LABELS[axis])}</th>`).join('')}</tr></thead><tbody>` +
    agents.map(agent => `<tr><td>${htmlEscape(agent.name)}</td>${RADAR_AXES.map(axis => {
      const value = agent.dimensions[axis];
      return `<td>${value === null || value === undefined ? 'unavailable' : value}</td>`;
    }).join('')}</tr>`).join('') +
    '</tbody></table></section>';
  const historySection = history.length === 0 ? '' :
    `<section><h2>历史趋势</h2>${history.length > 1 ? trendSvg(history) : ''}<table><thead><tr><th>Run</th><th>Pass rate</th></tr></thead><tbody>` +
    history.map(entry => `<tr><td>${htmlEscape(entry.label)}</td><td>${(entry.passRate * 100).toFixed(1)}%</td></tr>`).join('') +
    '</tbody></table></section>';
  const comparisonSection = comparisons.length === 0 ? '' :
    '<section><h2>改进与退化</h2><ul>' + comparisons.map(comparison =>
      `<li>${htmlEscape(comparison.scenarioId)}: functional=${htmlEscape(comparison.functional)}, performance=${htmlEscape(comparison.performance)}</li>`).join('') + '</ul></section>';
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>MCP Hub Benchmark</title><style>',
    'body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;background:Canvas;color:CanvasText}',
    'main{width:min(960px,92vw);margin:4vh auto 8vh}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2rem}',
    'table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid GrayText;padding:.45rem;text-align:left}',
    '.muted{color:GrayText}.ring{fill:none;stroke:#999;stroke-width:.5}.axis{stroke:#999;stroke-width:.5}',
    '.shape{fill:rgba(40,111,120,.25);stroke:#286F78;stroke-width:1.5}.label{font-size:9px}',
    '.trend{fill:none;stroke:#286F78;stroke-width:2}',
    '</style></head><body><main>',
    '<h1>MCP Hub Benchmark</h1>',
    `<p class="muted">environment: ${htmlEscape(environments.join(', ') || 'not-executed')} · samples: ${repeats.length} · passed: ${passed} · p95: ${p95 === null ? 'unavailable' : p95 + 'ms'}</p>`,
    `<section><h2>六维能力</h2>${radarSvg(dimensions)}<table><thead><tr><th>Dimension</th><th>Value (0-100)</th></tr></thead><tbody>${dimensionRows}</tbody></table></section>`,
    agentTable,
    historySection,
    comparisonSection,
    `<section><h2>场景结果</h2><table><thead><tr><th>Scenario</th><th>Category</th><th>Status</th><th>Repeats</th><th>p95 (ms)</th></tr></thead><tbody>${scenarioRows}</tbody></table></section>`,
    `<section><h2>失败原因</h2>${failures.length === 0 ? '<p class="muted">none</p>' : '<ul>' + failures.map(failure =>
      `<li>${htmlEscape(failure.scenarioId)} #${failure.repeat}: ${htmlEscape(failure.error)}</li>`).join('') + '</ul>'}</section>`,
    `<section><h2>覆盖与缺失证据</h2><p>Unavailable metrics: tokenCount, cost, cpuMs, memoryMb</p>` +
      (noEvidence.length === 0 ? '' : '<p>Scenarios without execution evidence: ' + noEvidence.map(htmlEscape).join(', ') + '</p>') + '</section>',
    '<footer class="muted">Generated from stored results only; no third-party tracking.</footer>',
    '</main></body></html>',
  ].join('\n');
}
