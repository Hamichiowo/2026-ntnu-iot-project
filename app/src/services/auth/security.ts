import { createHash, timingSafeEqual } from 'node:crypto';

export type AuthRole = 'administrator' | 'operator' | 'viewer';

const APR1_ALPHABET = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const USERNAME = /^[A-Za-z0-9._-]{3,64}$/;
const ROLES = new Set<AuthRole>(['administrator', 'operator', 'viewer']);

export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 24 * 60 * 60 * 1000;
export const SESSION_ROTATE_MS = 15 * 60 * 1000;
export const SESSION_TOUCH_MS = 5 * 60 * 1000;

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const normalizeUsername = (value: string) => value.trim().toLowerCase();
export const validUsername = (value: unknown): value is string => typeof value === 'string' && USERNAME.test(value);
export const validPassword = (value: unknown): value is string => typeof value === 'string' && value.length >= 12 && value.length <= 1024;
export const validRole = (value: unknown): value is AuthRole => typeof value === 'string' && ROLES.has(value as AuthRole);
export const mayMutate = (role: AuthRole) => role === 'administrator' || role === 'operator';
export const mayManageUsers = (role: AuthRole) => role === 'administrator';

function md5(...parts: Array<string | Buffer>): Buffer {
  const hash = createHash('md5');
  for (const part of parts) hash.update(part);
  return hash.digest();
}

function encodeApr1(a: number, b: number, c: number, length: number): string {
  let value = (a << 16) | (b << 8) | c;
  let result = '';
  for (let index = 0; index < length; index += 1) {
    result += APR1_ALPHABET[value & 0x3f];
    value >>= 6;
  }
  return result;
}

export function apr1(password: string, rawSalt: string): string {
  const salt = rawSalt.replace(/^\$apr1\$/, '').split('$')[0]!.slice(0, 8);
  const passwordBytes = Buffer.from(password);
  const saltBytes = Buffer.from(salt);
  const magic = Buffer.from('$apr1$');
  const alternate = md5(passwordBytes, saltBytes, passwordBytes);
  const initial = createHash('md5').update(passwordBytes).update(magic).update(saltBytes);

  for (let remaining = passwordBytes.length; remaining > 0; remaining -= 16) {
    initial.update(alternate.subarray(0, Math.min(16, remaining)));
  }
  for (let value = passwordBytes.length; value > 0; value >>= 1) {
    initial.update(value & 1 ? Buffer.from([0]) : passwordBytes.subarray(0, 1));
  }

  let result = initial.digest();
  for (let round = 0; round < 1000; round += 1) {
    const next = createHash('md5');
    next.update(round & 1 ? passwordBytes : result);
    if (round % 3 !== 0) next.update(saltBytes);
    if (round % 7 !== 0) next.update(passwordBytes);
    next.update(round & 1 ? result : passwordBytes);
    result = next.digest();
  }

  return `$apr1$${salt}$${encodeApr1(result[0]!, result[6]!, result[12]!, 4)}${encodeApr1(result[1]!, result[7]!, result[13]!, 4)}${encodeApr1(result[2]!, result[8]!, result[14]!, 4)}${encodeApr1(result[3]!, result[9]!, result[15]!, 4)}${encodeApr1(result[4]!, result[10]!, result[5]!, 4)}${encodeApr1(0, 0, result[11]!, 2)}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (hash.startsWith('$apr1$')) return safeEqual(apr1(password, hash), hash);
  try { return await Bun.password.verify(password, hash); } catch { return false; }
}

export const passwordNeedsUpgrade = (hash: string) => !hash.startsWith('$argon2id$');

export const hashPassword = (password: string) => Bun.password.hash(password, {
  algorithm: 'argon2id', memoryCost: 65536, timeCost: 3,
});

export function sessionDeadline(now: number, absoluteExpiresAt: number) {
  return Math.min(now + SESSION_IDLE_MS, absoluteExpiresAt);
}

export const shouldRotate = (rotatedAt: number, now: number) => now - rotatedAt >= SESSION_ROTATE_MS;
export const shouldTouch = (lastSeenAt: number, now: number) => now - lastSeenAt >= SESSION_TOUCH_MS;
