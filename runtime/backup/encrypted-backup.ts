import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Encrypted, integrity-checked backups for private runtime data.
 *
 * The archive is AES-256-GCM with a manifest holding the plaintext SHA-256, so
 * a restore verifies both the ciphertext authentication tag and the content
 * digest. The key is supplied by the operator (kept separate from the backup)
 * and never written into the archive or its manifest.
 */

export interface BackupManifest {
  schemaVersion: 1;
  algorithm: 'aes-256-gcm';
  createdAt: number;
  plaintextBytes: number;
  sha256: string;
  iv: string;
}

export interface BackupArchive {
  manifest: BackupManifest;
  ciphertext: string;
}

const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

function assertKey(key: unknown): asserts key is Buffer {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new TypeError('backup_key_must_be_32_bytes');
}

function digest(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function createEncryptedBackup(data: Buffer, key: Buffer, { createdAt = Date.now() }: { createdAt?: number } = {}): BackupArchive {
  assertKey(key);
  if (!Buffer.isBuffer(data) || data.length === 0 || data.length > MAX_BACKUP_BYTES) throw new TypeError('invalid_backup_data');
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) throw new TypeError('invalid_created_at');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  return {
    manifest: {
      schemaVersion: 1, algorithm: 'aes-256-gcm', createdAt,
      plaintextBytes: data.length, sha256: digest(data), iv: iv.toString('base64'),
    },
    ciphertext: ciphertext.toString('base64'),
  };
}

export function restoreEncryptedBackup(archive: BackupArchive, key: Buffer): Buffer {
  assertKey(key);
  const manifest = archive?.manifest;
  if (!manifest || manifest.schemaVersion !== 1 || manifest.algorithm !== 'aes-256-gcm' ||
      typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256) ||
      typeof manifest.iv !== 'string' || typeof archive.ciphertext !== 'string') {
    throw new TypeError('invalid_backup_archive');
  }
  const iv = Buffer.from(manifest.iv, 'base64');
  const raw = Buffer.from(archive.ciphertext, 'base64');
  if (iv.length !== 12 || raw.length < 17) throw new TypeError('invalid_backup_archive');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  const plaintext = Buffer.concat([decipher.update(raw.subarray(0, -16)), decipher.final()]);
  if (plaintext.length !== manifest.plaintextBytes || digest(plaintext) !== manifest.sha256) {
    throw new Error('backup_integrity_check_failed');
  }
  return plaintext;
}
