import type { Clock, NetworkPort, RandomSource } from '../core/ports.ts';
import { assertSafeTarget } from '../core/network-guard.ts';
import { randomId } from '../util.ts';

/** Platform-neutral primitives. A self-hosted host reuses these unchanged. */
export const systemClock: Clock = Object.freeze({
  nowSeconds: () => Math.floor(Date.now() / 1000),
  nowMillis: () => Date.now(),
  isoNow: () => new Date().toISOString(),
});

export const cryptoRandom: RandomSource = Object.freeze({
  bytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
  id: () => randomId(),
});

export const fetchNetwork: NetworkPort = Object.freeze({
  fetch: (input: RequestInfo | URL, init?: RequestInit) => {
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    assertSafeTarget(target);
    return fetch(input, init);
  },
});
