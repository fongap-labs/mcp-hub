import type { Artifacts, ScenarioStep } from '../core/types.ts';
import type { AdapterCapabilities, AdapterContext, BenchmarkAdapter } from './types.ts';
import { readBoundedText } from './bounded.ts';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** A benchmark HTTP target must be loopback: model-free runs never reach the
 *  internet, and the mock server is local. */
export function assertLoopbackBaseUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new TypeError('invalid_base_url'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError('invalid_base_url');
  if (!LOOPBACK_HOSTS.has(url.hostname)) throw new TypeError('benchmark_http_adapter_is_loopback_only');
  if (url.username || url.password) throw new TypeError('invalid_base_url');
  return url;
}

export interface HttpAdapterOptions {
  baseUrl: string;
  headers?: Record<string, string>;
  maxResponseBytes?: number;
}

export function createHttpAdapter({ baseUrl, headers = {}, maxResponseBytes = 262144 }: HttpAdapterOptions): BenchmarkAdapter {
  const base = assertLoopbackBaseUrl(baseUrl);
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > 1024 * 1024) {
    throw new TypeError('invalid_max_response_bytes');
  }
  const responses: Array<{ status: number; path: string; body: unknown }> = [];

  return {
    id: 'http',
    async discoverCapabilities(): Promise<AdapterCapabilities> {
      let reachable = false;
      try {
        const probe = await fetch(base.origin, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(2000) });
        reachable = true;
        await probe.body?.cancel();
      } catch { reachable = false; }
      return { id: 'http', modes: ['direct', 'scripted'], features: reachable ? ['http', 'reachable'] : ['http', 'unreachable'] };
    },
    async prepare(): Promise<void> { responses.length = 0; },
    async execute(step: ScenarioStep, context: AdapterContext): Promise<unknown> {
      if (step.action !== 'request') throw new Error('unknown_action:' + step.action);
      const args = step.arguments ?? {};
      const method = typeof args.method === 'string' ? args.method.toUpperCase() : 'GET';
      const target = new URL(typeof args.path === 'string' ? args.path : '/', base);
      if (target.origin !== base.origin) throw new Error('cross_origin_request');
      const extraHeaders = args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)
        ? Object.fromEntries(Object.entries(args.headers).map(([key, value]) => [key, String(value)])) : {};
      const response = await fetch(target, {
        method,
        headers: { ...headers, ...extraHeaders },
        body: args.body === undefined ? undefined : JSON.stringify(args.body),
        redirect: 'error',
        signal: context.signal,
      });
      const text = await readBoundedText(response, maxResponseBytes);
      let body: unknown = text;
      try { body = JSON.parse(text); } catch { /* keep text */ }
      const record = { status: response.status, path: target.pathname, body };
      responses.push(record);
      return record;
    },
    async collect(): Promise<Artifacts> {
      return {
        output: responses,
        files: {},
        toolCalls: [],
        externalModelRequests: 0,
        status: 'completed',
      };
    },
    async cancel(): Promise<void> { /* requests are bound to the run signal */ },
    async cleanup(): Promise<void> { responses.length = 0; },
  };
}
