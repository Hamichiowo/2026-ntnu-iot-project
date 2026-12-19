// Request bodies of the clip, garment and session routes. Pure (also used by tests); a bad body
// throws HttpError(400).
import { HttpError } from '../../lib/errors';
import { checkKeys, isObject, isUuid } from '../../lib/validation';
import { MATERIALS, STYLES, type Material } from './prediction';

export const METHODS = ['hx711_raw', 'ads1115_raw', 'touch_raw'] as const;
export type Method = typeof METHODS[number];
export type Outcome = 'dry' | 'early' | 'cancel';

const MIN = 60000;

export interface GarmentDraft { name: string; style: string; color: string; material: Material }

// Clip and garment names: 1–40 characters after trimming (they are stored trimmed).
export const validName = (v: unknown) => typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 40;

const GARMENT_FIELDS: Record<string, (value: unknown) => boolean> = {
  name: validName,
  style: (v) => (STYLES as readonly unknown[]).includes(v),
  color: (v) => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v),
  material: (v) => (MATERIALS as readonly unknown[]).includes(v),
};

// partial: PATCH (any subset, at least one); otherwise all four fields are required.
export function parseGarment(body: unknown, partial = false): Partial<GarmentDraft> {
  if (!isObject(body)) throw new HttpError(400, '內容必須是 JSON 物件');
  checkKeys(body, Object.keys(GARMENT_FIELDS));
  const out: Record<string, unknown> = {};
  for (const [key, valid] of Object.entries(GARMENT_FIELDS)) {
    if (body[key] === undefined) {
      if (!partial) throw new HttpError(400, `缺少欄位 ${key}`);
      continue;
    }
    if (!valid(body[key])) throw new HttpError(400, `欄位 ${key} 格式錯誤`);
    out[key] = key === 'name' ? (body[key] as string).trim() : body[key];
  }
  if (partial && !Object.keys(out).length) throw new HttpError(400, '沒有要更新的欄位');
  return out as Partial<GarmentDraft>;
}

// POST /garments: the garment fields plus an optional is_demo (default false).
export function parseNewGarment(body: unknown): { draft: GarmentDraft; isDemo: boolean } {
  if (!isObject(body)) throw new HttpError(400, '內容必須是 JSON 物件');
  const { is_demo: isDemo = false, ...rest } = body;
  if (typeof isDemo !== 'boolean') throw new HttpError(400, '欄位 is_demo 格式錯誤');
  return { draft: parseGarment(rest) as GarmentDraft, isDemo };
}

export interface ClipPatch { name?: string; airbox_id?: string | null; predict_method?: Method; clip_weight_g?: number | null }
export const AIRBOX_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
export function parseClipPatch(body: unknown): ClipPatch {
  if (!isObject(body)) throw new HttpError(400, '內容必須是 JSON 物件');
  checkKeys(body, ['name', 'airbox_id', 'predict_method', 'clip_weight_g']);
  const out: ClipPatch = {};
  if (body.name !== undefined) {
    if (!validName(body.name)) throw new HttpError(400, '欄位 name 格式錯誤');
    out.name = (body.name as string).trim();
  }
  if (body.airbox_id !== undefined) {
    if (body.airbox_id !== null && !(typeof body.airbox_id === 'string' && AIRBOX_ID.test(body.airbox_id))) {
      throw new HttpError(400, '欄位 airbox_id 格式錯誤');
    }
    out.airbox_id = body.airbox_id as string | null;
  }
  if (body.predict_method !== undefined) {
    if (!(METHODS as readonly unknown[]).includes(body.predict_method)) throw new HttpError(400, '欄位 predict_method 格式錯誤');
    out.predict_method = body.predict_method as Method;
  }
  // Weight of the clip itself, added to a typed-in dry weight (dryWeight.ts). null clears it.
  if (body.clip_weight_g !== undefined) {
    const w = body.clip_weight_g;
    if (w !== null && !(typeof w === 'number' && Number.isFinite(w) && w >= 0 && w < 1000)) {
      throw new HttpError(400, '欄位 clip_weight_g 必須是 0～1000 公克，或 null');
    }
    out.clip_weight_g = w as number | null;
  }
  if (!Object.keys(out).length) throw new HttpError(400, '沒有要更新的欄位');
  return out;
}

// demo (demo clips only): the seed of the simulated curves, and how long ago to start the session so
// that the garment is already as dry as the person chose (the page works that out from the seed).
export interface DemoStart { seed: number; elapsed_min: number }
// No garment at all = 未指定衣物, like a session the clip starts by itself.
export type StartBody = ({ clip_id: string } | { clip_id: string; garment_id: string } | { clip_id: string; garment: GarmentDraft }) & { demo?: DemoStart };
export function parseStart(body: unknown): StartBody {
  if (!isObject(body)) throw new HttpError(400, '內容必須是 JSON 物件');
  checkKeys(body, ['clip_id', 'garment_id', 'garment', 'demo']);
  if (!isUuid(body.clip_id)) throw new HttpError(400, '欄位 clip_id 必須是衣夾的 UUID');
  let demo: DemoStart | undefined;
  if (body.demo !== undefined) {
    const d = body.demo as Record<string, unknown>;
    if (!isObject(d) || Object.keys(d).some((k) => k !== 'seed' && k !== 'elapsed_min') ||
        !Number.isInteger(d.seed) || (d.seed as number) < 0 || (d.seed as number) > 2147483647 ||
        !Number.isInteger(d.elapsed_min) || (d.elapsed_min as number) < 0 || (d.elapsed_min as number) > 7 * 1440) {
      throw new HttpError(400, '欄位 demo 必須是 { seed: 0～2147483647, elapsed_min: 0～10080 }');
    }
    demo = { seed: d.seed as number, elapsed_min: d.elapsed_min as number };
  }
  const withDemo = <T extends object>(start: T) => (demo ? { ...start, demo } : start);
  if (body.garment_id !== undefined && body.garment !== undefined) {
    throw new HttpError(400, 'garment_id 與 garment 最多只能提供一個');
  }
  if (body.garment_id === undefined && body.garment === undefined) return withDemo({ clip_id: body.clip_id });
  if (body.garment_id !== undefined) {
    if (!isUuid(body.garment_id)) throw new HttpError(400, '欄位 garment_id 必須是衣物的 UUID');
    return withDemo({ clip_id: body.clip_id, garment_id: body.garment_id });
  }
  return withDemo({ clip_id: body.clip_id, garment: parseGarment(body.garment) as GarmentDraft });
}

export function parseGarmentId(body: unknown): string {
  if (!isObject(body) || !isUuid(body.garment_id)) throw new HttpError(400, '欄位 garment_id 必須是衣物的 UUID');
  return body.garment_id;
}

// PATCH /sessions/:id on an ended record: move it to another garment and/or correct its times.
// The longest record that can be set is RECORD_MAX_MS (the time editor shows at most two days).
export const RECORD_MAX_MS = 48 * 60 * MIN;
export interface RecordPatch { garment_id?: string; started_at?: Date; ended_at?: Date }
export function parseRecordPatch(body: unknown): RecordPatch {
  if (!isObject(body)) throw new HttpError(400, '內容必須是 JSON 物件');
  checkKeys(body, ['garment_id', 'started_at', 'ended_at']);
  const out: RecordPatch = {};
  if (body.garment_id !== undefined) {
    if (!isUuid(body.garment_id)) throw new HttpError(400, '欄位 garment_id 必須是衣物的 UUID');
    out.garment_id = body.garment_id;
  }
  for (const key of ['started_at', 'ended_at'] as const) {
    if (body[key] === undefined) continue;
    const date = typeof body[key] === 'string' ? new Date(body[key] as string) : new Date(NaN);
    if (!Number.isFinite(date.getTime())) throw new HttpError(400, `欄位 ${key} 時間格式錯誤`);
    out[key] = date;
  }
  if (!Object.keys(out).length) throw new HttpError(400, '沒有要更新的欄位');
  if (out.started_at && out.ended_at) checkRecordTimes(out.started_at, out.ended_at);
  return out;
}

export function checkRecordTimes(start: Date, end: Date, now?: Date) {
  if (start >= end) throw new HttpError(400, '結束需晚於開始');
  if (end.getTime() - start.getTime() > RECORD_MAX_MS) throw new HttpError(400, '一筆紀錄最長 48 小時');
  if (now && end > now) throw new HttpError(400, '結束時間不能晚於現在');
}

export function parseOutcome(body: unknown): Outcome {
  if (!isObject(body)) throw new HttpError(400, '內容必須是 JSON 物件');
  checkKeys(body, ['outcome']);
  if (body.outcome !== 'dry' && body.outcome !== 'early' && body.outcome !== 'cancel') {
    throw new HttpError(400, 'outcome 必須是 dry、early 或 cancel');
  }
  return body.outcome;
}

// GET /sessions: optional start / end (on started_at) and limit 1–1000 (default 200).
export function parseRecordsQuery(query: { start?: string; end?: string; limit?: string }) {
  const parseTime = (text: string | undefined) => {
    if (text === undefined) return null;
    const date = new Date(text);
    if (!Number.isFinite(date.getTime())) throw new HttpError(400, 'start／end 時間格式錯誤');
    return date;
  };
  const start = parseTime(query.start);
  const end = parseTime(query.end);
  if (start && end && start > end) throw new HttpError(400, '結束需晚於開始');
  const limitText = query.limit ?? '200';
  const limit = Number(limitText);
  if (!/^\d+$/.test(limitText) || limit < 1 || limit > 1000) throw new HttpError(400, 'limit 必須為 1～1000');
  return { start, end, limit };
}
