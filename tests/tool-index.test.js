import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolIndex } from '../src/core/tool-index.ts';

const tools = [
  { toolId: 'github:github_get_repository', moduleId: 'github', name: 'github_get_repository', description: 'Read GitHub repository metadata', tags: ['repo', 'read'] },
  { toolId: 'github:github_list_issues', moduleId: 'github', name: 'github_list_issues', description: 'List issues, excluding pull requests', tags: ['issue'] },
  { toolId: 'stats:stats_describe', moduleId: 'stats', name: 'stats_describe', description: '描述性统计：均值、中位数、方差', tags: ['statistics'] },
  { toolId: 'stats:pharma_similarity_factor', moduleId: 'stats', name: 'pharma_similarity_factor', description: 'Similarity factor f2 for dissolution profiles', tags: ['pharma', 'statistics'] },
];

test('indexes declarations without duplicating identities', () => {
  const index = new ToolIndex().addAll(tools);
  assert.equal(index.size, 4);
  assert.deepEqual(index.list().map(tool => tool.toolId), tools.map(tool => tool.toolId).sort());
  assert.throws(() => index.add(tools[0]), /invalid_or_duplicate_tool/);
  assert.throws(() => index.add({ ...tools[0], toolId: '' }), /invalid_or_duplicate_tool/);
});

test('search ranks names above descriptions and stays deterministic', () => {
  const index = new ToolIndex().addAll(tools);
  const hits = index.search('repository');
  assert.equal(hits[0].tool.toolId, 'github:github_get_repository');
  const ranked = index.search('statistics');
  assert.deepEqual(ranked.map(hit => hit.tool.toolId), ['stats:stats_describe', 'stats:pharma_similarity_factor'],
    'Synonym expansion ranks the tool whose description matches directly first');
});

test('search matches Chinese descriptions', () => {
  const index = new ToolIndex().addAll(tools);
  const hits = index.search('统计');
  assert.deepEqual(hits.map(hit => hit.tool.toolId), ['stats:stats_describe', 'stats:pharma_similarity_factor'],
    'Direct Chinese matches rank above synonym matches');
});

test('authorization filters results and the limit is bounded', () => {
  const index = new ToolIndex().addAll(tools);
  const allowed = index.search('github', { allowedToolIds: ['github:github_list_issues'] });
  assert.deepEqual(allowed.map(hit => hit.tool.toolId), ['github:github_list_issues']);
  assert.equal(index.search('', { limit: 2 }).length, 2);
  assert.throws(() => index.search('', { limit: 0 }), /invalid_limit/);
  assert.throws(() => index.search('', { limit: 101 }), /invalid_limit/);
});

test('synonyms and parameter names are searchable', () => {
  const withParams = tools.map(tool => tool.toolId === 'github:github_get_repository'
    ? { ...tool, parameters: ['owner', 'repo'] } : tool);
  const index = new ToolIndex().addAll(withParams);
  assert.equal(index.search('仓库')[0].tool.toolId, 'github:github_get_repository', 'Chinese synonym expands to repository');
  assert.equal(index.search('owner')[0].tool.toolId, 'github:github_get_repository', 'Parameter names are indexed');
  assert.deepEqual(index.search('类似'), [], 'Unknown terms do not match');
  const custom = new ToolIndex({ synonyms: { dissolution: ['溶出'] } }).addAll(tools);
  assert.equal(custom.search('溶出')[0].tool.toolId, 'stats:pharma_similarity_factor', 'Custom synonyms expand the query');
});
