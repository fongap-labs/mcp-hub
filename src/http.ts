/** Bounded HTTP body reading shared by inbound requests and upstream responses. */
export class BodyLimitError extends Error {
  readonly limit: number;
  constructor(limit: number) {
    super(`Body exceeds ${limit} bytes`);
    this.name = 'BodyLimitError';
    this.limit = limit;
  }
}

async function readStreamLimited(stream: ReadableStream<Uint8Array> | null, max: number): Promise<string> {
  if (!stream) return '';
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      // Stop pulling from the stream as soon as the cap is crossed; the
      // remainder is never buffered in memory.
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw new BodyLimitError(max);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function declaredLength(headers: Headers): number | null {
  const raw = headers.get('Content-Length');
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** Read a request body with an enforced byte cap, rejecting early when Content-Length already exceeds it. */
export async function requestTextLimited(request: Request, max: number): Promise<string> {
  const declared = declaredLength(request.headers);
  if (declared !== null && declared > max) throw new BodyLimitError(max);
  return readStreamLimited(request.body, max);
}

/** Read an upstream response body with an enforced byte cap and cancel the stream on overflow. */
export async function responseTextLimited(response: Response, max: number): Promise<string> {
  const declared = declaredLength(response.headers);
  if (declared !== null && declared > max) {
    await response.body?.cancel().catch(() => undefined);
    throw new BodyLimitError(max);
  }
  return readStreamLimited(response.body, max);
}
