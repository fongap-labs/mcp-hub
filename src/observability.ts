import { redact } from './gateway/redaction.ts';

const MAX_MESSAGE_LENGTH = 500;

/** Emit a bounded, redacted failure record. Raw exceptions and request
 *  content are never logged because they can contain credentials. */
export function logFailure(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : 'Error';
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({
    level: 'error',
    scope,
    error: { name, message: redact(message).slice(0, MAX_MESSAGE_LENGTH) },
  }));
}

/**
 * Structured operational events with a fixed schema. Only known fields are
 * copied: arbitrary request content can never leak into the log through an
 * extra property, and every string is redacted and bounded.
 */

export type EventSeverity = 'info' | 'warn' | 'error';

export interface OperationalEventInput {
  type: string;
  severity?: EventSeverity;
  requestId?: string;
  clientId?: string;
  toolId?: string;
  outcome?: string;
  durationMs?: number;
}

export interface OperationalEvent {
  schemaVersion: 1;
  type: string;
  severity: EventSeverity;
  timestamp: number;
  requestId?: string;
  clientId?: string;
  toolId?: string;
  outcome?: string;
  durationMs?: number;
}

const EVENT_NAME = /^[a-z][a-z0-9._-]{0,63}$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const SEVERITIES: readonly EventSeverity[] = ['info', 'warn', 'error'];
const MAX_DURATION_MS = 3600000;

function boundedIdentifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new TypeError('invalid_' + label);
  return redact(value).slice(0, 200);
}

export function operationalEvent(input: OperationalEventInput, now: () => number = Date.now): OperationalEvent {
  if (!input || typeof input.type !== 'string' || !EVENT_NAME.test(input.type)) throw new TypeError('invalid_event_type');
  const severity = input.severity ?? 'info';
  if (!SEVERITIES.includes(severity)) throw new TypeError('invalid_severity');
  const event: OperationalEvent = { schemaVersion: 1, type: input.type, severity, timestamp: now() };
  if (input.requestId !== undefined) event.requestId = boundedIdentifier(input.requestId, 'request_id');
  if (input.clientId !== undefined) event.clientId = boundedIdentifier(input.clientId, 'client_id');
  if (input.toolId !== undefined) event.toolId = boundedIdentifier(input.toolId, 'tool_id');
  if (input.outcome !== undefined) {
    if (typeof input.outcome !== 'string' || !EVENT_NAME.test(input.outcome)) throw new TypeError('invalid_outcome');
    event.outcome = input.outcome;
  }
  if (input.durationMs !== undefined) {
    if (typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs) ||
        input.durationMs < 0 || input.durationMs > MAX_DURATION_MS) throw new TypeError('invalid_duration');
    event.durationMs = Math.round(input.durationMs);
  }
  return Object.freeze(event);
}

/** Emits one JSON line; the sink is injectable for tests. */
export function logEvent(input: OperationalEventInput, sink: (line: string) => void = line => console.log(line)): OperationalEvent {
  const event = operationalEvent(input);
  sink(JSON.stringify(event));
  return event;
}
