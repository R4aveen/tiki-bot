/**
 * Datos personales cifrados (AES-256-GCM + gzip). El repo solo guarda
 * vault/bundle.enc; la llave vive en la variable de entorno DATA_KEY.
 * Formato: [iv 12 bytes][tag 16 bytes][ciphertext]
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { StyleProfile } from './style/profile';

export interface VaultData {
  style: StyleProfile;
  /** [rel, context, reply] */
  examples: [string, string, string][];
}

function keyFrom(b64: string): Buffer {
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new Error('DATA_KEY tiene que ser 32 bytes en base64');
  return key;
}

export function sealVault(data: VaultData, keyB64: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(keyB64), iv);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(data), { level: 9 })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function openVault(buf: Buffer, keyB64: string): VaultData {
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(keyB64), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
  return JSON.parse(gunzipSync(plain).toString('utf8')) as VaultData;
}
