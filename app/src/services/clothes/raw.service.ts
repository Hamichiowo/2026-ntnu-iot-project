// Clip readings for the pages: which air box a clip is paired with, the readings next to the air box
// values, and the CSV export (with weight, resistance and the outdoor observations of the time).
import { requireSql } from '../../db/client';
import { clipAirboxSetting, defaultClipId } from '../../db/repositories/clips.repo';
import { clothesRawPage, historyBucketSeconds, type RawRow } from '../../db/repositories/clothes-raw.repo';
import { lastReportingDevice, airReadings, type AirReading } from '../../db/repositories/sensors.repo';
import { WEATHER_FIELDS, stationHistory, type StationSetting, type WeatherField } from '../../db/repositories/weather.repo';
import { OUTDOOR_LOOKBACK_MS, attachOutdoor, storedForHistory, type OutdoorValues } from '../weather/observations';

export { historyBucketSeconds };
export type { AirReading };

// ===== Air box (MAPS) temperature / humidity alongside the clip =====
// The air box reports about once a minute, so each clip reading takes the latest air reading
// at or before it, as long as that reading is no older than AIR_MAX_AGE_MS (otherwise blank).
export const AIR_MAX_AGE_MS = 5 * 60000;

// The air box for a clip that has none set: CLOTHES_AIRBOX_ID, else the one that reported most recently.
export async function fallbackAirboxId(): Promise<string | null> {
  if (process.env.CLOTHES_AIRBOX_ID) return process.env.CLOTHES_AIRBOX_ID;
  return lastReportingDevice();
}

// Which air box to pair with a clip (default: the first real clip): the clip's own setting
// (clips.airbox_id), else the fallback above.
export async function clothesAirboxId(clipId?: string): Promise<string | null> {
  const id = clipId ?? await defaultClipId();
  const own = id ? await clipAirboxSetting(id) : null;
  return own ?? fallbackAirboxId();
}

// Both lists must be in time order. Rounded to 0.01 so the CSV stays readable.
export function attachAir<T extends CsvRow>(rows: T[], air: AirReading[], maxAgeMs = AIR_MAX_AGE_MS): T[] {
  const round = (value: number | null) => value == null ? null : Math.round(value * 100) / 100;
  let next = 0;
  let current: AirReading | null = null;
  for (const row of rows) {
    const time = new Date(row.timestamp).getTime();
    while (next < air.length && new Date(air[next].timestamp).getTime() <= time) current = air[next++];
    const fresh = current && time - new Date(current.timestamp).getTime() <= maxAgeMs ? current : null;
    row.air_temp = round(fresh?.temp ?? null); row.air_humi = round(fresh?.humi ?? null);
  }
  return rows;
}

// ===== CSV =====
// Only the clip's raw counts: grams and ohms are shown on the web (weight.ts, resistance.ts), not exported.
// out_*: the fixed CWA station (weather_stations) in force at the reading, latest observation at or
// before it; blank when there is none recent enough (see OUTDOOR_MAX_AGE_MS).
export const OUTDOOR_CSV_COLUMNS: Record<WeatherField, string> = {
  temp: 'out_temp_c', hum: 'out_humi_pct', wind_speed: 'out_wind_ms', rain_1h_mm: 'out_rain_1h_mm', rain_day_mm: 'out_rain_day_mm',
  sunshine_h: 'out_sunshine_h', sunshine_1h_h: 'out_sunshine_1h_h', radiation_1h_mj: 'out_radiation_1h_mj',
};
export const CSV_HEADER = 'time_taipei,timestamp_utc,hx711_raw,ads1115_raw,touch_raw,air_temp_c,air_humi_pct,' +
  WEATHER_FIELDS.map((field) => OUTDOOR_CSV_COLUMNS[field]).join(',') + '\n';
export type CsvRow = RawRow & {
  air_temp?: number | null; air_humi?: number | null; outdoor?: OutdoorValues;
};
const TAIPEI_MS = 8 * 60 * 60000;
const csvValue = (value: number | null | undefined) => value == null ? '' : String(value);

// One CSV line per raw reading; time_taipei is what the dashboard shows, timestamp_utc is exact.
export function clothesCsvLine(row: CsvRow) {
  const time = new Date(row.timestamp);
  const taipei = new Date(time.getTime() + TAIPEI_MS).toISOString().replace('T', ' ').slice(0, 23);
  return `${taipei},${time.toISOString()},${csvValue(row.hx711_raw)},${csvValue(row.ads1115_raw)},${csvValue(row.touch_raw)},` +
    `${csvValue(row.air_temp)},${csvValue(row.air_humi)},` +
    `${WEATHER_FIELDS.map((field) => csvValue(row.outdoor?.[field])).join(',')}\n`;
}

// Raw (never averaged) rows in time order, read in pages so a week of data (1 Hz in older recordings) is not held in memory.
export async function* clothesExportRows(start: Date, end: Date, pageSize = 5000, airboxId: string | null = null, clipId: string | null = null) {
  requireSql('clothes');  // without the database the export fails (503), it is not an empty file
  if (!clipId) return;
  // Outdoor observations are a bonus like the air box: unreadable or not stored yet = blank cells.
  const stations = await stationHistory().catch(() => [] as StationSetting[]);
  let after: { timestamp: Date | string; id: string } | null = null;
  while (true) {
    const rows: CsvRow[] = await clothesRawPage(clipId, start, end, pageSize, after);
    if (rows.length && airboxId) {
      const first = new Date(rows[0].timestamp), last = new Date(rows[rows.length - 1].timestamp);
      attachAir(rows, await airReadings(airboxId, new Date(first.getTime() - AIR_MAX_AGE_MS), last));
    }
    if (rows.length && stations.length) {
      const first = new Date(rows[0].timestamp), last = new Date(rows[rows.length - 1].timestamp);
      const observations = await storedForHistory(stations, new Date(first.getTime() - OUTDOOR_LOOKBACK_MS), last).catch(() => []);
      attachOutdoor(rows, observations);
    }
    yield rows;
    if (rows.length < pageSize) return;
    after = rows[rows.length - 1];
  }
}
