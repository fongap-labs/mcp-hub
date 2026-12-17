import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DirectHandler } from '../adapters/direct.ts';

/** Deterministic fixture tools used by the built-in benchmark scenarios.
 *  They touch only the isolated workspace and never the network. */
export const fixtureHandlers: Record<string, DirectHandler> = {
  'text.transform': step => {
    const input = String(step.arguments?.input ?? '');
    const operation = step.arguments?.operation;
    if (operation === 'upper') return input.toUpperCase();
    if (operation === 'reverse') return [...input].reverse().join('');
    throw new Error('unsupported_operation');
  },
  'math.mean': step => {
    const values = step.arguments?.values;
    if (!Array.isArray(values) || values.length === 0 ||
        !values.every(value => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('invalid_values');
    }
    return values.reduce((total, value) => total + value, 0) / values.length;
  },
  'math.round': step => {
    const value = step.arguments?.value;
    const digits = step.arguments?.digits ?? 0;
    if (typeof value !== 'number' || !Number.isFinite(value) ||
        typeof digits !== 'number' || !Number.isSafeInteger(digits) || digits < 0 || digits > 6) {
      throw new Error('invalid_round');
    }
    return Number(value.toFixed(digits));
  },
  'file.write': (step, context) => {
    const path = String(step.arguments?.path ?? '');
    const content = String(step.arguments?.content ?? '');
    const target = join(context.workspace, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    return { written: path };
  },
};
