import type { DataObject } from '../types.ts';
import { encoder } from '../util.ts';

/**
 * Notification types this deployment can emit on a subscriptions/listen
 * stream. The tool catalog is static per deployment and no resources or
 * prompts are exposed, so nothing is currently supported; the filter is still
 * validated and acknowledged so clients can demultiplex the stream.
 */
const SUPPORTED_FILTERS: readonly string[] = [];

const BOOLEAN_FILTERS = ['toolsListChanged', 'promptsListChanged', 'resourcesListChanged'];

export type SubscriptionResult =
  | { ok: true; response: Response }
  | { ok: false; message: string };

function acknowledged(id: string | number, filter: DataObject): string {
  return 'data: ' + JSON.stringify({
    jsonrpc: '2.0',
    method: 'notifications/subscriptions/acknowledged',
    params: {
      _meta: { 'io.modelcontextprotocol/subscriptionId': id },
      notifications: filter,
    },
  }) + '\n\n';
}

/**
 * Opens the long-lived SSE stream for subscriptions/listen. The stream stays
 * open until the client disconnects; per the transport, closing the response
 * stream is the cancellation signal. The acknowledgment is always the first
 * message and reflects only the notification types the server agreed to send.
 */
export function openSubscriptionStream(request: Request, id: string | number, params: DataObject): SubscriptionResult {
  const requested = params.notifications;
  if (requested !== undefined && (!requested || typeof requested !== 'object' || Array.isArray(requested))) {
    return { ok: false, message: 'Invalid params: notifications must be an object' };
  }
  const source = (requested ?? {}) as DataObject;
  for (const key of BOOLEAN_FILTERS) {
    if (source[key] !== undefined && typeof source[key] !== 'boolean') {
      return { ok: false, message: 'Invalid params: ' + key + ' must be a boolean' };
    }
  }
  if (source.resourceSubscriptions !== undefined &&
      (!Array.isArray(source.resourceSubscriptions) || !source.resourceSubscriptions.every(uri => typeof uri === 'string'))) {
    return { ok: false, message: 'Invalid params: resourceSubscriptions must be an array of URIs' };
  }
  const accepted: DataObject = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || value === false) continue;
    if (!SUPPORTED_FILTERS.includes(key)) continue;
    accepted[key] = value;
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(acknowledged(id, accepted)));
      const close = (): void => { try { controller.close(); } catch { /* already closed */ } };
      if (request.signal.aborted) close();
      else request.signal.addEventListener('abort', close, { once: true });
    },
  });
  return {
    ok: true,
    response: new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    }),
  };
}
