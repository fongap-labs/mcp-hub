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
