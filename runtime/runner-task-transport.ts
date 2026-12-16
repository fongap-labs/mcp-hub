/**
 * Runner-side transport for the privately authenticated Runtime service.
 * It implements the existing RunnerTaskPort contract but NEVER receives the
 * task body or Coding Engine result; the trusted Runtime executes in place.
 */

export interface RunnerTaskOffer {
  dispatchId: string;
  taskRef: string;
  resourceKey: string;
  leaseId: string;
}

export type RuntimeHandoffStatus = 'completed' | 'failed' | 'reconciliation_pending' | 'cancel_recorded' | 'outcome_uncertain';

export interface RuntimeHandoff {
  status: RuntimeHandoffStatus;
  dispatchId: string;
}

export interface RunnerRuntimeTaskPort {
  loadAcceptedTask(offer: RunnerTaskOffer): Promise<RuntimeHandoff>;
  cancellationRequested(offer: RunnerTaskOffer): Promise<void>;
  fenceTask(offer: RunnerTaskOffer): Promise<RuntimeHandoff>;
}

export type RuntimeTransport = (input: string, init: RequestInit) => Promise<Response>;

export interface RunnerRuntimeTaskPortOptions {
  origin: string;
  runnerRuntimeToken: string;
  transport?: RuntimeTransport;
}

const HANDOFF_STATUSES: ReadonlySet<string> = new Set([
  'completed', 'failed', 'reconciliation_pending', 'cancel_recorded', 'outcome_uncertain',
]);

function safeOrigin(input: string): string {
  const url = new URL(input);
  const loopback = url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === '[::1]');
  if ((url.protocol !== 'https:' && !loopback) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('runtime_service_origin_invalid');
  }
  return url.origin;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function createRunnerRuntimeTaskPort({ origin, runnerRuntimeToken, transport = fetch }: RunnerRuntimeTaskPortOptions): RunnerRuntimeTaskPort {
  const base = safeOrigin(origin);
  if (typeof runnerRuntimeToken !== 'string' ||
      !/^[A-Za-z0-9._~-]{32,256}$/.test(runnerRuntimeToken)) {
    throw new TypeError('runtime_runner_token_invalid');
  }
  if (typeof transport !== 'function') throw new TypeError('runtime_transport_invalid');

  async function post(path: string, offer: RunnerTaskOffer): Promise<RuntimeHandoff> {
    const body = {
      dispatchId: offer.dispatchId,
      taskRef: offer.taskRef,
      resourceKey: offer.resourceKey,
      leaseId: offer.leaseId,
    };
    const response = await transport(base + path, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + runnerRuntimeToken,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    // No raw error bodies: they may originate from misconfigured proxies.
    if (!response.ok) throw new Error('runtime_handoff_rejected_' + response.status);
    if (Number(response.headers.get('content-length') || 0) > 4096) {
      throw new Error('runtime_handoff_invalid_response');
    }
    const text = await response.text();
    if (text.length > 4096) throw new Error('runtime_handoff_invalid_response');
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw new Error('runtime_handoff_invalid_response'); }
    if (!isRecord(data) || data.dispatchId !== body.dispatchId ||
        typeof data.status !== 'string' || !HANDOFF_STATUSES.has(data.status)) {
      throw new Error('runtime_handoff_invalid_response');
    }
    return { status: data.status as RuntimeHandoffStatus, dispatchId: body.dispatchId };
  }

  return {
    loadAcceptedTask(offer) { return post('/runtime/v1/tasks/execute', offer); },
    async cancellationRequested(offer) {
      await post('/runtime/v1/tasks/cancel', offer);
    },
    async fenceTask(offer) {
      const response = await post('/runtime/v1/tasks/fence', offer);
      if (!['outcome_uncertain', 'reconciliation_pending'].includes(response.status)) {
        throw new Error('runtime_fence_not_confirmed');
      }
      return response;
    },
  };
}
