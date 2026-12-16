import type { CredentialStore, Database, QueuePort } from '../core/ports.ts';
import type { Env } from '../types.ts';
import { seal, unseal } from '../crypto.ts';

/** Cloudflare bindings already satisfy the narrow ports; these adapters keep
 *  the binding names out of the core. */
export function cloudflareDatabase(database: Database): Database {
  return database;
}

export function cloudflareQueue(queue?: QueuePort): QueuePort | null {
  return queue ?? null;
}

/** Keyring-backed credential storage. The sealed envelope never leaves this
 *  adapter in plaintext form. */
export function keyringCredentialStore(env: Env): CredentialStore {
  return {
    async seal(subject, secret) {
      const value = await seal(env, subject, secret);
      return { keyId: value.key_id, iv: value.iv, ciphertext: value.ciphertext };
    },
    async unseal(subject, sealed) {
      return unseal(env, { key_id: sealed.keyId, iv: sealed.iv, ciphertext: sealed.ciphertext, owner: subject });
    },
  };
}
