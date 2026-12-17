import type { MockProtocol } from './engine.ts';

/**
 * Records mock exchanges with redaction and replays them offline. A replay file
 * is evidence, never a source of truth: it is marked `simulated`.
 */

export interface RecordedExchange {
  protocol: MockProtocol;
  request: unknown;
  responseEvents: readonly string[];
  status: number;
}

export interface ReplayFile {
  schemaVersion: 1;
  simulated: true;
  exchanges: RecordedExchange[];
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /Bearer\s+[A-Za-z0-9._-]{8,}/gi,
];
const SECRET_KEYS = /authorization|api[-_]?key|cookie|token|secret|password/i;

export function redactRecord(value: unknown): unknown {
  const walk = (input: unknown): unknown => {
    if (typeof input === 'string') {
      let output = input;
      for (const pattern of SECRET_PATTERNS) output = output.replace(pattern, '[REDACTED]');
      return output;
    }
    if (Array.isArray(input)) return input.map(item => walk(item));
    if (input && typeof input === 'object') {
      const output: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(input)) {
        output[key] = SECRET_KEYS.test(key) ? '[REDACTED]' : walk(child);
      }
      return output;
    }
    return input;
  };
  return walk(value);
}

export class MockRecorder {
  readonly #exchanges: RecordedExchange[] = [];
  readonly #now: () => number;

  constructor({ now = Date.now }: { now?: () => number } = {}) { this.#now = now; }

  get size(): number { return this.#exchanges.length; }

  record(exchange: RecordedExchange): void {
    if (!exchange || !['openai-chat', 'openai-responses', 'anthropic-messages'].includes(exchange.protocol)) {
      throw new TypeError('invalid_protocol');
    }
    if (!Number.isSafeInteger(exchange.status) || exchange.status < 0) throw new TypeError('invalid_status');
    if (!Array.isArray(exchange.responseEvents)) throw new TypeError('invalid_response_events');
    this.#exchanges.push(Object.freeze({
      protocol: exchange.protocol,
      request: redactRecord(exchange.request),
      responseEvents: Object.freeze([...exchange.responseEvents]),
      status: exchange.status,
    }));
  }

  export(): ReplayFile & { createdAt: number } {
    return { schemaVersion: 1, simulated: true, createdAt: this.#now(), exchanges: [...this.#exchanges] };
  }
}

const keyOf = (protocol: MockProtocol, request: unknown): string => protocol + ':' + JSON.stringify(request);

/** Offline replay: exact-match by default, or strict ordering when requested. */
export class ReplayStore {
  readonly #exchanges: readonly RecordedExchange[];
  readonly #strict: boolean;
  #index = 0;

  constructor(file: { exchanges?: readonly RecordedExchange[] }, { strictOrdering = false }: { strictOrdering?: boolean } = {}) {
    if (!file || !Array.isArray(file.exchanges)) throw new TypeError('invalid_replay_file');
    this.#exchanges = file.exchanges;
    this.#strict = strictOrdering;
  }

  next(protocol: MockProtocol, request: unknown): RecordedExchange | undefined {
    const key = keyOf(protocol, redactRecord(request));
    if (this.#strict) {
      const candidate = this.#exchanges[this.#index];
      if (candidate && keyOf(candidate.protocol, candidate.request) === key) {
        this.#index += 1;
        return candidate;
      }
      return undefined;
    }
    return this.#exchanges.find(exchange => keyOf(exchange.protocol, exchange.request) === key);
  }

  get size(): number { return this.#exchanges.length; }
}
