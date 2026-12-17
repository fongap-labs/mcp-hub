import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encodeSse, type MockModelEngine, type MockProtocol } from './engine.ts';
import { MockRecorder } from './recorder.ts';
import { FaultInjector } from './faults.ts';

/**
 * Loopback-only mock model server. It speaks the streaming (SSE) shape of
 * OpenAI Chat Completions, OpenAI Responses and Anthropic Messages, and never
 * contacts a real model service.
 */

export interface MockServerRequest {
  protocol: MockProtocol;
  path: string;
  body: unknown;
}

export interface MockModelServer {
  readonly baseUrl: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly requests: readonly MockServerRequest[];
}

export interface MockServerOptions {
  engine: MockModelEngine;
  recorder?: MockRecorder;
  faults?: FaultInjector;
  host?: string;
  port?: number;
  maxRequestBytes?: number;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const ROUTES: Readonly<Record<string, MockProtocol>> = Object.freeze({
  '/v1/chat/completions': 'openai-chat',
  '/v1/responses': 'openai-responses',
  '/v1/messages': 'anthropic-messages',
});

async function readBody(request: import('node:http').IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).byteLength;
    if (size > limit) throw new Error('request_too_large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createMockModelServer({
  engine, recorder = new MockRecorder(), faults, host = '127.0.0.1', port = 0, maxRequestBytes = 1048576,
}: MockServerOptions): MockModelServer {
  if (!engine || typeof engine.handleTurn !== 'function') throw new TypeError('mock_engine_required');
  if (!LOOPBACK.has(host)) throw new TypeError('mock_server_is_loopback_only');
  if (!Number.isSafeInteger(maxRequestBytes) || maxRequestBytes < 1 || maxRequestBytes > 4 * 1024 * 1024) {
    throw new TypeError('invalid_max_request_bytes');
  }
  const requests: MockServerRequest[] = [];
  let server: Server | null = null;

  const sendEvents = (response: import('node:http').ServerResponse, events: readonly string[], abortAfter?: number): void => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    const limit = abortAfter === undefined ? events.length : Math.min(abortAfter, events.length);
    for (let index = 0; index < limit; index += 1) response.write(events[index]);
    if (abortAfter !== undefined && abortAfter < events.length) {
      response.destroy();
      return;
    }
    response.end();
  };

  const handler = async (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse): Promise<void> => {
    const path = (request.url ?? '/').split('?')[0]!;
    if (path === '/health') { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"ok":true}'); return; }
    const protocol = ROUTES[path];
    if (!protocol || request.method !== 'POST') { response.writeHead(404, { 'content-type': 'application/json' }); response.end('{"error":"not_found"}'); return; }
    let body: unknown;
    try {
      const raw = await readBody(request, maxRequestBytes);
      body = raw.trim() === '' ? {} : JSON.parse(raw);
    } catch {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end('{"error":"invalid_request"}');
      return;
    }
    requests.push({ protocol, path, body });

    const fault = faults?.evaluate() ?? null;
    if (fault !== null) {
      const outcome = FaultInjector.outcome(fault);
      if (outcome.kind === 'timeout' || outcome.connectionDrop) { response.destroy(); return; }
      if (outcome.rawBody !== undefined) {
        response.writeHead(outcome.status, { 'content-type': 'application/json' });
        response.end(outcome.rawBody);
        return;
      }
      if (outcome.abortAfterEvents !== undefined) {
        sendEvents(response, encodeSse(protocol, engine.handleTurn(), engine.chunkSize), outcome.abortAfterEvents);
        return;
      }
      if (outcome.duplicate) {
        const events = encodeSse(protocol, engine.handleTurn(), engine.chunkSize);
        sendEvents(response, [...events, ...events]);
        return;
      }
      response.writeHead(outcome.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(outcome.body ?? { error: { code: fault } }));
      return;
    }

    const events = encodeSse(protocol, engine.handleTurn(), engine.chunkSize);
    recorder.record({ protocol, request: body, responseEvents: events, status: 200 });
    sendEvents(response, events);
  };

  return {
    get baseUrl(): string {
      const address = server?.address() as AddressInfo | null;
      if (!address) throw new Error('mock_server_not_started');
      return 'http://' + host + ':' + address.port;
    },
    requests,
    async start(): Promise<void> {
      if (server) return;
      server = createServer((request, response) => { void handler(request, response); });
      await new Promise<void>((resolve, reject) => {
        server!.once('error', reject);
        server!.listen(port, host, () => resolve());
      });
    },
    async stop(): Promise<void> {
      if (!server) return;
      const closing = server;
      server = null;
      await new Promise<void>(resolve => closing.close(() => resolve()));
    },
  };
}
