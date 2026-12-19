// Adding a clip by its QR sticker. A clip's claim code is made from its device id and the site's
// secret (HMAC-SHA256, 8 characters without 0/O/1/I), so nothing has to be stored per clip or written
// into the firmware: the devices page prints the sticker, scanning it opens /claim?d=<id>&c=<code>.
// Until it is added, a clip that reports is only listed as unclaimed and its readings are dropped.
import { createHmac, timingSafeEqual } from 'node:crypto';
import * as repo from '../../db/repositories/clips.repo';
import { HttpError, mapConstraint, sqlState } from '../../lib/errors';
import { checkKeys, isObject } from '../../lib/validation';
import { globalEventBus } from '../../lib/event-bus';
import { isDeviceId } from './topics';

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';  // 32 characters, none that look alike
export const CODE_LENGTH = 8;

/** The claim code of a device id under a secret, e.g. K7Q2M9XD (shown as K7Q2-M9XD). */
export function claimCodeFor(secret: string, deviceId: string): string {
  const digest = createHmac('sha256', secret).update(deviceId).digest();
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[digest[i] % 32];
  return code;
}
/** What a person typed or a QR held: case, spaces and dashes do not matter. */
export const normalizeCode = (text: string) => text.toUpperCase().replace(/[\s-]/g, '');
export function codeMatches(secret: string, deviceId: string, typed: string): boolean {
  const want = Buffer.from(claimCodeFor(secret, deviceId));
  const got = Buffer.from(normalizeCode(typed));
  return got.length === want.length && timingSafeEqual(got, want);
}

let secret: string | null = null;
const siteSecret = async () => (secret ??= await repo.claimSecret());

export function parseDeviceId(value: unknown): string {
  const id = typeof value === 'string' ? value.trim().toUpperCase().replace(/[:-]/g, '') : value;
  if (!isDeviceId(id)) throw new HttpError(400, '衣夾編號是 12 位英數字（0–9、A–F），例如 FC012CD245E0');
  return id;
}

export async function listUnclaimed() {
  return (await repo.listUnclaimed()).map((d) => ({
    device_id: d.device_id, first_seen_at: d.first_seen_at.toISOString(), last_seen_at: d.last_seen_at.toISOString(),
  }));
}

/** For the sticker: the device's code (works for a clip that has never reported, too). */
export async function codeOf(deviceId: string) {
  return { device_id: deviceId, code: claimCodeFor(await siteSecret(), deviceId) };
}

/** For /claim: whether it is added already, and whether the server has heard from it. */
export async function claimStatus(deviceId: string) {
  const [clip, seen] = await Promise.all([repo.clipOfDevice(deviceId), repo.unclaimedDevice(deviceId)]);
  return {
    device_id: deviceId,
    clip: clip ? { id: clip.id, name: clip.name } : null,
    seen_at: seen ? seen.last_seen_at.toISOString() : null,
  };
}

export function parseClaim(body: unknown): { deviceId: string; code: string; name: string | null } {
  if (!isObject(body)) throw new HttpError(400, '內容必須是物件');
  checkKeys(body, ['device_id', 'code', 'name']);
  const deviceId = parseDeviceId(body.device_id);
  if (typeof body.code !== 'string' || !body.code.trim()) throw new HttpError(400, '請輸入認領碼');
  let name: string | null = null;
  if (body.name != null) {
    if (typeof body.name !== 'string') throw new HttpError(400, '名稱必須是文字');
    name = body.name.trim() || null;
    if (name && name.length > 40) throw new HttpError(400, '名稱最多 40 個字');
  }
  return { deviceId, code: body.code, name };
}

export async function claim(input: { deviceId: string; code: string; name: string | null }) {
  if (!codeMatches(await siteSecret(), input.deviceId, input.code)) throw new HttpError(400, '認領碼不對，請重新掃描衣夾上的 QR code');
  const existing = await repo.clipOfDevice(input.deviceId);
  if (existing) throw new HttpError(409, `這支衣夾已經新增過了（${existing.name}）`);
  let result;
  // Two clips added at once can pick the same 衣夾-NN: try the next free one. A name the user typed
  // is reported instead, and the same clip added twice at once is "already added".
  for (let attempt = 0; ; attempt += 1) {
    try {
      result = await repo.claimDevice(input.deviceId, input.name);
      break;
    } catch (error) {
      const again = await repo.clipOfDevice(input.deviceId);
      if (again) throw new HttpError(409, `這支衣夾已經新增過了（${again.name}）`);
      if (input.name === null && sqlState(error) === '23505' && attempt < 4) continue;
      mapConstraint(error, '這個名稱已經有其他衣夾在用');
    }
  }
  globalEventBus.emit('drying_changed', { entity: 'clip', action: 'create', id: result.id, timestamp: new Date().toISOString() });
  return { id: result.id, name: result.name };
}
