/**
 * Forwarding guard for federated calls: a request carries the chain it has
 * traversed, so a cycle is detected before the next hop and the total number
 * of hops is bounded. The same context travels in an HTTP header with strict
 * length and entry limits so a malicious peer cannot grow it without bound.
 */

export interface ForwardingContext {
  traceId: string;
  /** Node ids in visit order; the origin is first. */
  visited: readonly string[];
  hops: number;
}

export type ForwardingDenial = 'loop_detected' | 'max_hops_exceeded' | 'invalid_context';

export interface ForwardingDecision {
  allowed: boolean;
  reason?: ForwardingDenial;
  next: ForwardingContext;
}

export const MAX_FORWARD_HOPS = 8;
export const MAX_VISITED_NODES = 16;
export const FORWARDING_HEADER = 'Mcp-Forwarding';
const TRACE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

export function beginForwarding(traceId: string): ForwardingContext {
  if (typeof traceId !== 'string' || !TRACE_ID.test(traceId)) throw new TypeError('invalid_trace_id');
  return Object.freeze({ traceId, visited: Object.freeze([]), hops: 0 });
}

function validContext(context: ForwardingContext): boolean {
  return Boolean(context) && typeof context.traceId === 'string' && TRACE_ID.test(context.traceId) &&
    Array.isArray(context.visited) && context.visited.length <= MAX_VISITED_NODES &&
    context.visited.every(node => typeof node === 'string' && NODE_ID.test(node)) &&
    new Set(context.visited).size === context.visited.length &&
    Number.isSafeInteger(context.hops) && context.hops >= 0 &&
    context.hops === context.visited.length;
}

/** Records the next hop or refuses it because of a loop or the hop limit. */
export function forward(context: ForwardingContext, targetNodeId: string,
  { maxHops = MAX_FORWARD_HOPS }: { maxHops?: number } = {}): ForwardingDecision {
  if (!validContext(context)) return { allowed: false, reason: 'invalid_context', next: context };
  if (!Number.isSafeInteger(maxHops) || maxHops < 1 || maxHops > MAX_FORWARD_HOPS) throw new TypeError('invalid_max_hops');
  if (typeof targetNodeId !== 'string' || !NODE_ID.test(targetNodeId)) {
    return { allowed: false, reason: 'invalid_context', next: context };
  }
  if (context.visited.includes(targetNodeId)) return { allowed: false, reason: 'loop_detected', next: context };
  if (context.hops + 1 > maxHops) return { allowed: false, reason: 'max_hops_exceeded', next: context };
  return {
    allowed: true,
    next: Object.freeze({
      traceId: context.traceId,
      visited: Object.freeze([...context.visited, targetNodeId]),
      hops: context.hops + 1,
    }),
  };
}

/** `traceId;nodeA,nodeB` - bounded and parseable in one pass. */
export function encodeForwardingHeader(context: ForwardingContext): string {
  if (!validContext(context)) throw new TypeError('invalid_context');
  return context.traceId + ';' + context.visited.join(',');
}

export function decodeForwardingHeader(value: string | null): ForwardingContext | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return null;
  const separator = value.indexOf(';');
  if (separator <= 0) return null;
  const traceId = value.slice(0, separator);
  const rest = value.slice(separator + 1);
  const visited = rest === '' ? [] : rest.split(',');
  const context: ForwardingContext = { traceId, visited, hops: visited.length };
  return validContext(context) ? Object.freeze({ ...context, visited: Object.freeze(visited) }) : null;
}
