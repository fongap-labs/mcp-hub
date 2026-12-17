import type { Artifacts, AssertionVerdict, ScenarioAssertion } from '../core/types.ts';

/** Verifiers judge collected artifacts only: never the agent's own claims. */

function asText(value: unknown): string {
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

export function verifyAssertion(assertion: ScenarioAssertion, artifacts: Artifacts): AssertionVerdict {
  switch (assertion.type) {
    case 'equals': {
      const passed = JSON.stringify(artifacts.output) === JSON.stringify(assertion.value);
      return { passed, detail: passed ? 'output equals the expected value' : 'output differs: ' + asText(artifacts.output).slice(0, 200) };
    }
    case 'contains': {
      const needle = typeof assertion.value === 'string' ? assertion.value : asText(assertion.value);
      const passed = needle.length > 0 && (asText(artifacts.output) + ' ' + asText(artifacts.files)).includes(needle);
      return { passed, detail: passed ? 'expected content observed' : 'expected content missing' };
    }
    case 'file_exists': {
      const passed = typeof assertion.path === 'string' && Object.hasOwn(artifacts.files, assertion.path);
      return { passed, detail: (passed ? 'file exists: ' : 'file missing: ') + assertion.path };
    }
    case 'tool_execution_count': {
      const count = artifacts.toolCalls.filter(call => call.name === assertion.path).length;
      return { passed: count === assertion.expected, detail: `tool ${assertion.path} executed ${count} times (expected ${assertion.expected})` };
    }
    case 'external_model_requests': {
      return {
        passed: artifacts.externalModelRequests === assertion.expected,
        detail: `external model requests ${artifacts.externalModelRequests} (expected ${assertion.expected})`,
      };
    }
    case 'task_status': {
      return { passed: artifacts.status === assertion.expected, detail: `task status ${artifacts.status} (expected ${assertion.expected})` };
    }
    default:
      return { passed: false, detail: 'unknown assertion' };
  }
}

export function verifyAssertions(assertions: readonly ScenarioAssertion[], artifacts: Artifacts): AssertionVerdict[] {
  return assertions.map(assertion => verifyAssertion(assertion, artifacts));
}
