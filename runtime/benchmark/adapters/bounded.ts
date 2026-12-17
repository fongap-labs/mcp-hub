/** Reads a response body with a hard byte limit, cancelling the stream as soon
 *  as the limit is crossed. Shared by the HTTP and MCP benchmark adapters. */
export async function readBoundedText(response: Response, limit: number): Promise<string> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('invalid_limit');
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* already released */ }
  }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString('utf8');
}
