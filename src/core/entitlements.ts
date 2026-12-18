/**
 * Entitlement engine: grants a principal a quota for a skill (optionally a
 * pinned version), reserves units before execution and meters them afterwards.
 *
 * Reservation is atomic per grant: available = quota - consumed - reserved.
 * Commit and release are idempotent, so a lost response never double-charges.
 * Expiry is derived at check time; revocation is explicit and final.
 */

export type EntitlementState = 'active' | 'revoked';

export interface Entitlement {
  entitlementId: string;
  principalId: string;
  skillId: string;
  /** null grants every version of the skill. */
  version: string | null;
  quota: number;
  consumed: number;
  reserved: number;
  expiresAt: number | null;
  state: EntitlementState;
}

export type EntitlementDenial =
  | 'not_granted' | 'revoked' | 'expired' | 'version_mismatch'
  | 'insufficient_quota' | 'invalid_units' | 'unknown_reservation';

export interface EntitlementCheck {
  allowed: boolean;
  reason?: EntitlementDenial;
  remaining?: number;
  entitlementId?: string;
}

export interface Reservation {
  reservationId: string;
  entitlementId: string;
  units: number;
}

export type ReserveResult =
  | { ok: true; reservation: Reservation }
  | { ok: false; reason: EntitlementDenial };

export type SettlementResult =
  | { ok: true; consumed: number }
  | { ok: false; reason: EntitlementDenial };

interface ReservationState {
  entitlementId: string;
  units: number;
  state: 'reserved' | 'committed' | 'released';
}

const MAX_UNITS = 1000000;

function units(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > MAX_UNITS) {
    throw new TypeError('invalid_units');
  }
  return value as number;
}

export class EntitlementEngine {
  readonly #entitlements = new Map<string, Entitlement>();
  readonly #reservations = new Map<string, ReservationState>();
  readonly #now: () => number;
  #sequence = 0;

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.#now = now;
  }

  #id(prefix: string): string { this.#sequence += 1; return prefix + '_' + this.#sequence; }

  #expired(entitlement: Entitlement): boolean {
    return entitlement.expiresAt !== null && this.#now() >= entitlement.expiresAt;
  }

  grant(input: {
    entitlementId?: string; principalId: string; skillId: string; version?: string | null;
    quota: number; expiresAt?: number | null;
  }): Entitlement {
    if (typeof input?.principalId !== 'string' || !input.principalId) throw new TypeError('invalid_principal');
    if (typeof input.skillId !== 'string' || !input.skillId) throw new TypeError('invalid_skill');
    if (!Number.isSafeInteger(input.quota) || input.quota < 1 || input.quota > MAX_UNITS) throw new TypeError('invalid_quota');
    if (input.expiresAt !== undefined && input.expiresAt !== null &&
        (!Number.isSafeInteger(input.expiresAt) || input.expiresAt < 0)) throw new TypeError('invalid_expiry');
    const entitlementId = input.entitlementId ?? this.#id('ent');
    if (this.#entitlements.has(entitlementId)) throw new TypeError('duplicate_entitlement');
    const entitlement: Entitlement = Object.freeze({
      entitlementId, principalId: input.principalId, skillId: input.skillId,
      version: input.version ?? null, quota: input.quota, consumed: 0, reserved: 0,
      expiresAt: input.expiresAt ?? null, state: 'active',
    });
    this.#entitlements.set(entitlementId, entitlement);
    return entitlement;
  }

  get(entitlementId: string): Entitlement | undefined { return this.#entitlements.get(entitlementId); }

  /** Every grant in registration order, newest state included. */
  list(): Entitlement[] { return [...this.#entitlements.values()]; }

  /** Rehydrates a persisted grant without creating quota. Counters must be consistent. */
  restore(entitlement: Entitlement): Entitlement {
    const id = entitlement?.entitlementId;
    if (typeof id !== 'string' || !id) throw new TypeError('invalid_entitlement');
    if (this.#entitlements.has(id)) throw new TypeError('duplicate_entitlement');
    if (typeof entitlement.principalId !== 'string' || !entitlement.principalId) throw new TypeError('invalid_principal');
    if (typeof entitlement.skillId !== 'string' || !entitlement.skillId) throw new TypeError('invalid_skill');
    if (entitlement.version !== null && (typeof entitlement.version !== 'string' || !entitlement.version)) throw new TypeError('invalid_version');
    if (!Number.isSafeInteger(entitlement.quota) || entitlement.quota < 1 || entitlement.quota > MAX_UNITS) throw new TypeError('invalid_quota');
    if (!Number.isSafeInteger(entitlement.consumed) || entitlement.consumed < 0) throw new TypeError('invalid_consumed');
    if (!Number.isSafeInteger(entitlement.reserved) || entitlement.reserved < 0) throw new TypeError('invalid_reserved');
    if (entitlement.consumed + entitlement.reserved > entitlement.quota) throw new TypeError('invalid_counters');
    if (entitlement.expiresAt !== null && (!Number.isSafeInteger(entitlement.expiresAt) || entitlement.expiresAt < 0)) throw new TypeError('invalid_expiry');
    if (entitlement.state !== 'active' && entitlement.state !== 'revoked') throw new TypeError('invalid_state');
    const restored: Entitlement = Object.freeze({ ...entitlement });
    this.#entitlements.set(id, restored);
    return restored;
  }

  #evaluate(entitlement: Entitlement, skillId: string, version: string | undefined, needed: number): EntitlementCheck {
    if (entitlement.skillId !== skillId) return { allowed: false, reason: 'not_granted' };
    if (entitlement.state === 'revoked') return { allowed: false, reason: 'revoked' };
    if (this.#expired(entitlement)) return { allowed: false, reason: 'expired' };
    if (entitlement.version !== null && version !== entitlement.version) {
      return { allowed: false, reason: 'version_mismatch' };
    }
    const remaining = entitlement.quota - entitlement.consumed - entitlement.reserved;
    if (remaining < needed) return { allowed: false, reason: 'insufficient_quota' };
    return { allowed: true, remaining, entitlementId: entitlement.entitlementId };
  }

  /** First active grant (registration order) that satisfies the request. */
  check(principalId: string, skillId: string, { version, units: needed = 1 }: { version?: string; units?: number } = {}): EntitlementCheck {
    let count: number;
    try { count = units(needed); } catch { return { allowed: false, reason: 'invalid_units' }; }
    const priority: EntitlementDenial[] = ['revoked', 'expired', 'version_mismatch', 'insufficient_quota'];
    let best: EntitlementDenial | undefined;
    for (const entitlement of this.#entitlements.values()) {
      if (entitlement.principalId !== principalId) continue;
      const result = this.#evaluate(entitlement, skillId, version, count);
      if (result.allowed) return result;
      const reason = result.reason;
      if (reason && reason !== 'not_granted' && (best === undefined || priority.indexOf(reason) < priority.indexOf(best))) {
        best = reason;
      }
    }
    return { allowed: false, reason: best ?? 'not_granted' };
  }

  reserve(principalId: string, skillId: string, needed: number, { version }: { version?: string } = {}): ReserveResult {
    let count: number;
    try { count = units(needed); } catch { return { ok: false, reason: 'invalid_units' }; }
    for (const entitlement of this.#entitlements.values()) {
      if (entitlement.principalId !== principalId) continue;
      const result = this.#evaluate(entitlement, skillId, version, count);
      if (!result.allowed) continue;
      const updated: Entitlement = Object.freeze({ ...entitlement, reserved: entitlement.reserved + count });
      this.#entitlements.set(entitlement.entitlementId, updated);
      const reservationId = this.#id('res');
      this.#reservations.set(reservationId, { entitlementId: entitlement.entitlementId, units: count, state: 'reserved' });
      return { ok: true, reservation: { reservationId, entitlementId: entitlement.entitlementId, units: count } };
    }
    return { ok: false, reason: this.check(principalId, skillId, { version, units: count }).reason ?? 'not_granted' };
  }

  /** Meters a reservation exactly once; replay returns the same consumed total. */
  commit(reservationId: string): SettlementResult {
    const reservation = this.#reservations.get(reservationId);
    if (!reservation) return { ok: false, reason: 'unknown_reservation' };
    const entitlement = this.#entitlements.get(reservation.entitlementId)!;
    if (reservation.state === 'committed') return { ok: true, consumed: entitlement.consumed };
    if (reservation.state === 'released') return { ok: false, reason: 'unknown_reservation' };
    reservation.state = 'committed';
    const updated: Entitlement = Object.freeze({
      ...entitlement, reserved: entitlement.reserved - reservation.units,
      consumed: entitlement.consumed + reservation.units,
    });
    this.#entitlements.set(updated.entitlementId, updated);
    return { ok: true, consumed: updated.consumed };
  }

  release(reservationId: string): SettlementResult {
    const reservation = this.#reservations.get(reservationId);
    if (!reservation) return { ok: false, reason: 'unknown_reservation' };
    const entitlement = this.#entitlements.get(reservation.entitlementId)!;
    if (reservation.state === 'released') return { ok: true, consumed: entitlement.consumed };
    if (reservation.state === 'committed') return { ok: false, reason: 'unknown_reservation' };
    reservation.state = 'released';
    const updated: Entitlement = Object.freeze({ ...entitlement, reserved: entitlement.reserved - reservation.units });
    this.#entitlements.set(updated.entitlementId, updated);
    return { ok: true, consumed: updated.consumed };
  }

  /** Final: a revoked grant can never satisfy another request. */
  revoke(entitlementId: string): boolean {
    const entitlement = this.#entitlements.get(entitlementId);
    if (!entitlement || entitlement.state === 'revoked') return false;
    this.#entitlements.set(entitlementId, Object.freeze({ ...entitlement, state: 'revoked' }));
    return true;
  }
}
