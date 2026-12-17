/** Deterministic fault injection for model/protocol boundaries. Faults are
 *  simulated: they are marked as such and never reported as real model results. */

export type FaultKind =
  | 'rate_limit' | 'server_error' | 'timeout' | 'stream_abort' | 'invalid_json' | 'duplicate_response'
  | 'tool_lost' | 'plugin_crash' | 'context_exhausted' | 'file_conflict' | 'process_exit'
  | 'task_cancel' | 'pause_resume';

export interface FaultRule {
  kind: FaultKind;
  /** Trigger on the Nth boundary (1-based). */
  triggerOn: number;
  /** How many times the fault fires before auto-recovery (default 1). */
  times?: number;
}

export interface FaultOutcome {
  kind: FaultKind;
  simulated: true;
  status: number;
  body?: unknown;
  rawBody?: string;
  duplicate?: boolean;
  abortAfterEvents?: number;
  /** The connection drops without a response; a later attempt may succeed. */
  connectionDrop?: boolean;
}

const KINDS: readonly FaultKind[] = [
  'rate_limit', 'server_error', 'timeout', 'stream_abort', 'invalid_json', 'duplicate_response',
  'tool_lost', 'plugin_crash', 'context_exhausted', 'file_conflict', 'process_exit', 'task_cancel', 'pause_resume',
];

export class FaultInjector {
  readonly #rules: ReadonlyArray<Required<FaultRule>>;
  readonly #hits: number[];
  #attempt = 0;

  constructor(rules: readonly FaultRule[]) {
    if (!Array.isArray(rules)) throw new TypeError('invalid_fault_rules');
    this.#rules = rules.map(rule => {
      if (!rule || !KINDS.includes(rule.kind)) throw new TypeError('invalid_fault_kind');
      if (!Number.isSafeInteger(rule.triggerOn) || rule.triggerOn < 1) throw new TypeError('invalid_trigger');
      const times = rule.times ?? 1;
      if (!Number.isSafeInteger(times) || times < 1 || times > 10) throw new TypeError('invalid_times');
      return { kind: rule.kind, triggerOn: rule.triggerOn, times };
    }).sort((a, b) => a.triggerOn - b.triggerOn);
    this.#hits = this.#rules.map(() => 0);
  }

  get attempt(): number { return this.#attempt; }

  /** Call once per boundary. Returns at most one fault; after `times` it recovers. */
  evaluate(): FaultKind | null {
    this.#attempt += 1;
    for (const [index, rule] of this.#rules.entries()) {
      if (this.#attempt >= rule.triggerOn && this.#hits[index]! < rule.times) {
        this.#hits[index] = this.#hits[index]! + 1;
        return rule.kind;
      }
    }
    return null;
  }

  static outcome(kind: FaultKind): FaultOutcome {
    switch (kind) {
      case 'rate_limit':
        return { kind, simulated: true, status: 429, body: { error: { code: 'rate_limit', message: 'Too many requests' } } };
      case 'server_error':
        return { kind, simulated: true, status: 500, body: { error: { code: 'server_error', message: 'Internal failure' } } };
      case 'timeout':
        return { kind, simulated: true, status: 0 };
      case 'stream_abort':
        return { kind, simulated: true, status: 200, abortAfterEvents: 2 };
      case 'invalid_json':
        return { kind, simulated: true, status: 200, rawBody: '{"broken":' };
      case 'duplicate_response':
        return { kind, simulated: true, status: 200, duplicate: true };
      case 'tool_lost':
        return { kind, simulated: true, status: 502, body: { error: { code: 'tool_unavailable', message: 'Tool is no longer reachable' } } };
      case 'plugin_crash':
        return { kind, simulated: true, status: 500, body: { error: { code: 'plugin_crashed', message: 'Plugin process exited' } } };
      case 'context_exhausted':
        return { kind, simulated: true, status: 400, body: { error: { code: 'context_length_exceeded', message: 'Context window exhausted' } } };
      case 'file_conflict':
        return { kind, simulated: true, status: 409, body: { error: { code: 'file_conflict', message: 'Workspace file changed concurrently' } } };
      case 'process_exit':
        return { kind, simulated: true, status: 0, connectionDrop: true };
      case 'task_cancel':
        return { kind, simulated: true, status: 499, body: { error: { code: 'cancelled', message: 'Task was cancelled' } } };
      case 'pause_resume':
        return { kind, simulated: true, status: 0, connectionDrop: true };
      default:
        throw new TypeError('invalid_fault_kind');
    }
  }
}
