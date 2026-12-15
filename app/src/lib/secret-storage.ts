import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DbUnavailableError } from './errors';
export type SecretKeyName = 'LINE_BOT_TOKEN_ENCRYPTION_KEY' | 'FCM_TOKEN_ENCRYPTION_KEY';
function key(name: SecretKeyName): Buffer {
  const encoded = process.env[name]?.trim() ?? '';
  const value = Buffer.from(encoded, 'base64');
  if (value.length !== 32 || value.toString('base64') !== encoded) throw new DbUnavailableError('Private credential encryption');
  return value;
}
export function secretKeyConfigured(name: SecretKeyName): boolean { try { key(name); return true; } catch { return false; } }
export function encryptSecret(value: string, name: SecretKeyName, context: string): Buffer {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(name), nonce);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), encrypted]);
}
export function decryptSecret(value: Uint8Array, name: SecretKeyName, context: string): string {
  const bytes = Buffer.from(value);
  if (bytes.length < 30 || bytes[0] !== 1) throw new DbUnavailableError('Private credential format');
  const cipher = createDecipheriv('aes-256-gcm', key(name), bytes.subarray(1, 13));
  cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(bytes.subarray(13, 29));
  return Buffer.concat([cipher.update(bytes.subarray(29)), cipher.final()]).toString('utf8');
}
