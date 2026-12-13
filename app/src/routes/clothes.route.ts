// /api/v1/clothes/{latest,history,export,airboxes}: a clip's readings next to its air box.
import { Hono } from 'hono';
import { HttpError } from '../lib/errors';
import { isUuid, parseTimeRange } from '../lib/validation';
import { unavailable, type AppEnv } from '../middleware/error';
import { listAirboxes } from '../db/repositories/devices.repo';
import { airReadings, latestAir } from '../db/repositories/sensors.repo';
import { defaultClipId } from '../db/repositories/clips.repo';
import { clothesHistory, latestClothesRaw } from '../db/repositories/clothes-raw.repo';
import { mqttSubscriber } from '../services/mqtt/subscriber';
import { ingestState } from '../services/clothes/ingest.service';
import { AIRBOX_ID } from '../services/clothes/drying.validation';
import { CLIP_STALE_MS } from '../services/clothes/topics';
import { AIR_MAX_AGE_MS, CSV_HEADER, clothesAirboxId, clothesCsvLine, clothesExportRows } from '../services/clothes/raw.service';

export { CLIP_STALE_MS };
export const clothesRoute = new Hono<AppEnv>();

// Air box data is a bonus next to the clip: if it is missing or unreadable, clip data still works.
async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

// ?airbox=<device_id> picks the air box; without it, the clip's own setting (?clip=<uuid>, default
// the real clip), then CLOTHES_AIRBOX_ID, then the most recent one.
const badAirbox = () => new HttpError(400, 'airbox 或 clip 參數格式錯誤');
async function chosenAirbox(requested: string | undefined, clip: string | undefined) {
  if (requested !== undefined) {
    if (!AIRBOX_ID.test(requested)) throw badAirbox();
    return requested;
  }
  if (clip !== undefined && !isUuid(clip)) throw badAirbox();
  return optional(() => clothesAirboxId(clip));
}

// ?clip=<uuid> picks whose readings to return; without it, the first real clip.
const clipOf = async (clip: string | undefined) => clip ?? await defaultClipId();

// Air boxes for the dashboard picker; "connected" = online and reported within the last 5 minutes.
clothesRoute.get('/airboxes', unavailable('資料庫無法讀取，空氣盒子清單暫時不可用'), async (c) => {
  const boxes = await listAirboxes();
  const now = Date.now();
  const clip = c.req.query('clip');
  if (clip !== undefined && !isUuid(clip)) throw badAirbox();
  // default_id: the box this clip actually uses.
  return c.json({ success: true, default_id: await optional(() => clothesAirboxId(clip)), airboxes: boxes.map((box) => ({
    device_id: box.device_id, display_name: box.display_name, last_reading: box.last_reading,
    connected: box.online && box.last_reading !== null && now - new Date(box.last_reading).getTime() <= AIR_MAX_AGE_MS,
  })) });
});

clothesRoute.get('/latest', unavailable('資料庫無法讀取，請檢查後端與 PostgreSQL'), async (c) => {
  const airboxId = await chosenAirbox(c.req.query('airbox'), c.req.query('clip'));
  const data = await latestClothesRaw(await clipOf(c.req.query('clip')));
  const now = new Date();
  const ageMs = data ? Math.max(0, now.getTime() - new Date(data.timestamp).getTime()) : null;
  const reading = airboxId ? await optional(() => latestAir(airboxId)) : null;
  const airAgeMs = reading ? Math.max(0, now.getTime() - new Date(reading.timestamp).getTime()) : null;
  return c.json({
    success: true, data, server_time: now.toISOString(), age_ms: ageMs,
    air: airboxId ? { device_id: airboxId, ...reading, age_ms: airAgeMs, stale: airAgeMs === null || airAgeMs > AIR_MAX_AGE_MS } : null,
    stale: ageMs === null || ageMs > CLIP_STALE_MS, stale_after_ms: CLIP_STALE_MS,
    mqtt_connected: mqttSubscriber.isConnected(),
    ingestion_error: ingestState.lastError,
  });
});

export const EXPORT_MAX_DAYS = 7;
const DAY_MS = 24 * 60 * 60000;
const fileStamp = (date: Date) => new Date(date.getTime() + 8 * 60 * 60000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

// Raw CSV download for a closed time range (both ends required so the file is reproducible).
clothesRoute.get('/export', unavailable('資料庫無法讀取，暫時無法匯出'), async (c) => {
  const range = parseTimeRange(c.req.query(), { start: new Date(NaN), end: new Date(NaN) }, EXPORT_MAX_DAYS * DAY_MS, true);
  if (!range) throw new HttpError(400, `請提供 start 與 end，結束需晚於開始，最長 ${EXPORT_MAX_DAYS} 天`);
  const { start, end } = range;
  const airboxId = await chosenAirbox(c.req.query('airbox'), c.req.query('clip'));
  const clipId = await optional(() => clipOf(c.req.query('clip')));
  const pages = clothesExportRows(start, end, 5000, airboxId, clipId);
  // The first page is read before answering, so a database that cannot be read is a 503, not a broken file.
  const first = await pages.next();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      // BOM so Excel opens the UTF-8 file correctly.
      controller.enqueue(encoder.encode('﻿' + CSV_HEADER));
      if (first.value) controller.enqueue(encoder.encode(first.value.map(clothesCsvLine).join('')));
    },
    async pull(controller) {
      try {
        const page = await pages.next();
        if (page.done) return controller.close();
        if (page.value.length) controller.enqueue(encoder.encode(page.value.map(clothesCsvLine).join('')));
      } catch (err) { controller.error(err); }
    },
    async cancel() { await pages.return(undefined); },
  });
  const name = `clothes_raw_${fileStamp(start)}_${fileStamp(end)}.csv`;
  return new Response(body, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Cache-Control': 'no-store',
  } });
});

// One week: the clip detail page's longest view (the drying record editor asks for at most two days).
export const HISTORY_MAX_HOURS = 7 * 24;
clothesRoute.get('/history', unavailable('資料庫無法讀取，歷史資料暫時不可用'), async (c) => {
  const now = new Date();
  const range = parseTimeRange(c.req.query(), { start: new Date(now.getTime() - 15 * 60000), end: now }, HISTORY_MAX_HOURS * 60 * 60000);
  const limitText = c.req.query('limit') ?? '5000';
  const limit = Number(limitText);
  if (!range || !/^\d+$/.test(limitText) || !Number.isInteger(limit) || limit < 1 || limit > 5000) {
    throw new HttpError(400, `時間範圍最多${HISTORY_MAX_HOURS}小時，limit 必須為1～5000`);
  }
  const { start, end } = range;
  const airboxId = await chosenAirbox(c.req.query('airbox'), c.req.query('clip'));
  const result = await clothesHistory(start, end, limit, await clipOf(c.req.query('clip')));
  const air = airboxId ? await optional(() => airReadings(airboxId, start, end)) : null;
  return c.json({ success: true, start: start.toISOString(), end: end.toISOString(), ...result,
    air: airboxId ? { device_id: airboxId, records: air ?? [] } : null });
});
