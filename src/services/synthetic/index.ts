import type { Env, McpAuth, DataObject } from '../../types.ts';
import type { McpModule, McpTool } from '../../gateway/types.ts';
import { SYNTHETIC_RULE_ID, SYNTHETIC_RULE_VERSION, evaluateSyntheticProfile } from './rules.ts';

/**
 * Example private skill: callers can evaluate the rule and read interface
 * metadata, but never receive the rule implementation or its internal data.
 * The rule itself is synthetic and safe for public tests.
 */

/** Declared disclosure levels; enforcement is that the tools never return these assets. */
export const SYNTHETIC_DISCLOSURE = Object.freeze([
  Object.freeze({ asset: 'source-code', level: 'never' }),
  Object.freeze({ asset: 'prompt', level: 'never' }),
  Object.freeze({ asset: 'internal-rule', level: 'never' }),
  Object.freeze({ asset: 'knowledge', level: 'summary' }),
  Object.freeze({ asset: 'configuration', level: 'owner-only' }),
] as const);

const PROFILE = { type: 'array', items: { type: 'number' }, minItems: 1, maxItems: 1000 };

const TOOLS: readonly McpTool[] = Object.freeze([
  {
    name: 'synthetic_skill_info',
    description: 'Describe the synthetic skill: version, availability, classification and disclosure boundary.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'synthetic_rule_evaluate',
    description: 'Evaluate the synthetic profile rule. Returns the structured result only, never the rule internals.',
    inputSchema: {
      type: 'object', properties: { profile: PROFILE }, required: ['profile'], additionalProperties: false,
    },
  },
]);

export function listSyntheticTools(_env: Env, _auth: McpAuth): readonly McpTool[] {
  return TOOLS;
}

export async function callSyntheticTool(name: string, args: DataObject, _env: Env, _auth: McpAuth): Promise<unknown> {
  if (name === 'synthetic_skill_info') {
    return {
      skillId: 'synthetic.profile-band',
      version: SYNTHETIC_RULE_VERSION,
      ruleId: SYNTHETIC_RULE_ID,
      availabilityClass: 'A1',
      dataClassification: 'L1',
      disclosure: SYNTHETIC_DISCLOSURE,
      boundary: 'Only structured results and interface metadata are returned; rule internals are never disclosed.',
    };
  }
  if (name === 'synthetic_rule_evaluate') return evaluateSyntheticProfile(args.profile as number[]);
  throw new Error('unknown synthetic skill tool');
}

export const syntheticModule: McpModule = Object.freeze({
  id: 'synthetic',
  description: 'Synthetic private-skill example by Fongap Labs: deterministic rule evaluation with an explicit disclosure boundary.',
  instructions: 'Use synthetic_skill_info for interface metadata and synthetic_rule_evaluate to run the synthetic rule. Results are demonstration values, not regulatory conclusions.',
  endpoints: Object.freeze([
    Object.freeze({
      id: 'synthetic',
      path: '/synthetic',
      resourcePath: '/synthetic',
      metadataPath: '/.well-known/oauth-protected-resource/synthetic',
      name: 'mcp-hub-synthetic',
      title: 'Synthetic Skill MCP (Fongap Labs)',
    }),
  ]),
  listTools: listSyntheticTools,
  callTool: callSyntheticTool,
});
