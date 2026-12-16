import type { Env, McpAuth, DataObject } from '../../types.ts';
import type { McpModule, McpTool } from '../../gateway/types.ts';
import {
  binomialCumulative, binomialProbability, describe, normalProbability, similarityFactor,
} from './engine.ts';
import { STATS_METHODS } from './methods.ts';

const NUMBER = { type: 'number' };
const NUMBER_LIST = { type: 'array', items: { type: 'number' }, minItems: 1, maxItems: 1000 };

const TOOLS: readonly McpTool[] = Object.freeze([
  {
    name: 'stats_methods',
    description: 'List the professional methods with version, applicability, precision and limitations.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'stats_describe',
    description: 'Descriptive statistics (mean, median, quartiles, variance, standard deviation) for up to 1000 numeric values.',
    inputSchema: {
      type: 'object', properties: { values: NUMBER_LIST }, required: ['values'], additionalProperties: false,
    },
  },
  {
    name: 'stats_normal_probability',
    description: 'Cumulative probability P(X <= x) for a normal distribution.',
    inputSchema: {
      type: 'object',
      properties: { x: NUMBER, mean: NUMBER, standard_deviation: { type: 'number', minimum: 0 } },
      required: ['x'], additionalProperties: false,
    },
  },
  {
    name: 'stats_binomial_probability',
    description: 'Binomial point probability (or cumulative when requested) for k successes in n trials.',
    inputSchema: {
      type: 'object',
      properties: {
        k: { type: 'integer', minimum: 0 }, n: { type: 'integer', minimum: 1, maximum: 10000 },
        p: { type: 'number', minimum: 0, maximum: 1 }, cumulative: { type: 'boolean' },
      },
      required: ['k', 'n', 'p'], additionalProperties: false,
    },
  },
  {
    name: 'pharma_similarity_factor',
    description: 'Similarity factor f2 between paired reference and test profiles (equal length). Mathematical result only, not a regulatory conclusion.',
    inputSchema: {
      type: 'object', properties: { reference: NUMBER_LIST, test: NUMBER_LIST },
      required: ['reference', 'test'], additionalProperties: false,
    },
  },
]);

export function listStatsTools(_env: Env, _auth: McpAuth): readonly McpTool[] {
  return TOOLS;
}

export async function callStatsTool(name: string, args: DataObject, _env: Env, _auth: McpAuth): Promise<unknown> {
  if (name === 'stats_methods') return { methods: STATS_METHODS };
  if (name === 'stats_describe') return describe(args.values as number[]);
  if (name === 'stats_normal_probability') {
    return normalProbability(
      args.x as number,
      args.mean === undefined ? 0 : args.mean as number,
      args.standard_deviation === undefined ? 1 : args.standard_deviation as number,
    );
  }
  if (name === 'stats_binomial_probability') {
    return args.cumulative === true
      ? binomialCumulative(args.k as number, args.n as number, args.p as number)
      : binomialProbability(args.k as number, args.n as number, args.p as number);
  }
  if (name === 'pharma_similarity_factor') return similarityFactor(args.reference as number[], args.test as number[]);
  throw new Error('unknown statistics tool');
}

export const statsModule: McpModule = Object.freeze({
  id: 'stats',
  description: 'Deterministic statistical and professional computation by Fongap Labs. Results are mathematical values, not regulatory or medical conclusions.',
  instructions: 'Pass numeric arrays or scalar parameters. Every result carries its method name and version. Use private capabilities through the trusted Runtime when data may not leave the authorized environment.',
  endpoints: Object.freeze([
    Object.freeze({
      id: 'stats',
      path: '/stats',
      resourcePath: '/stats',
      metadataPath: '/.well-known/oauth-protected-resource/stats',
      name: 'mcp-hub-stats',
      title: 'Statistics MCP (Fongap Labs)',
    }),
  ]),
  listTools: listStatsTools,
  callTool: callStatsTool,
});
