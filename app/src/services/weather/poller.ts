import { evaluateWeatherNotification } from '../notifications/weather';
import { loadObservationDatasets, loadRainfall, type Observation, type RainObservation } from './cwa.client';
import { currentStation, insertWeatherRows, updateStationPlace, type WeatherRow } from '../../db/repositories/weather.repo';

// ==============================================================================
// 每 5 分鐘向氣象署抓一次，把網頁上設定的固定測站（weather_stations 最新一筆）存進 weather_obs；
// 雨量用同一個站號的雨量計（O-A0002）。
// O-A0003／O-A0002 每 10 分鐘更新，抓 5 分鐘一次才不會因為發布延遲漏掉一筆；重複的會被 UNIQUE 擋掉。
// 開放資料 API 只給最新一筆，沒抓到的時段之後補不回來（只能從 CODiS 下載逐時資料）。
// 還沒設定測站、或抓不到，就不寫，不會用舊資料或預設值冒充。
// ==============================================================================

export const POLL_INTERVAL_MS = 5 * 60 * 1000;

export const weatherPoller = {
  running: false,
  lastRunAt: null as string | null,
  lastSuccessAt: null as string | null,
  lastInserted: 0,
  lastError: null as string | null,
};

export function observationRow(station: Observation): WeatherRow {
  return {
    dataset: station.dataset, station_id: station.id, station_name: station.name, observed_at: station.observed_at,
    temp: station.temp, hum: station.hum, wind_speed: station.wind_speed, rain_day_mm: station.rain_mm,
    sunshine_h: station.sunshine_h, weather: station.weather,
  };
}

export function rainRow(station: RainObservation): WeatherRow {
  return {
    dataset: station.dataset, station_id: station.id, station_name: station.name, observed_at: station.observed_at,
    rain_day_mm: station.rain_day_mm, rain_1h_mm: station.rain_1h_mm,
  };
}

export async function pollWeatherOnce(): Promise<number> {
  const station = await currentStation();
  if (!station) {
    weatherPoller.lastError = '還沒設定氣象測站，請到戶外天氣頁選擇';
    weatherPoller.lastInserted = 0;
    await evaluateWeatherNotification([],null).catch(()=>console.warn('[Notifications] Weather state unavailable'));
    return 0;
  }
  const id = station.station_id;
  const problems: string[] = [];
  const rows: WeatherRow[] = [];

  const [observationResult, rainResult] = await Promise.allSettled([
    loadObservationDatasets({ fresh: true }), loadRainfall({ fresh: true }),
  ]);
  if (observationResult.status === 'fulfilled') {
    for (const result of observationResult.value) {
      if ('error' in result) { problems.push(result.error); continue; }
      const matched = result.stations.filter((item) => item.id === id);
      rows.push(...matched.map(observationRow));
      // A station carried over from older data does not know its county / town yet.
      const place = matched[0];
      if (place && station.id && (!station.county || !station.town) && place.town) {
        await updateStationPlace(station.id, place.county, place.town).catch(() => {});
        station.county = place.county; station.town = place.town;
      }
    }
    if (!rows.length) problems.push(`氣象站資料裡找不到測站 ${station.station_name}（${id}）`);
  } else {
    problems.push(String(observationResult.reason?.message ?? observationResult.reason));
  }
  if (rainResult.status === 'fulfilled') {
    rows.push(...rainResult.value.filter((item) => item.id === id).map(rainRow));
  } else {
    problems.push(String(rainResult.reason?.message ?? rainResult.reason));
  }

  const inserted = rows.length ? await insertWeatherRows(rows) : 0;
  weatherPoller.lastInserted = inserted;
  weatherPoller.lastError = problems.length ? problems.join('；') : null;
  if (rows.length) weatherPoller.lastSuccessAt = new Date().toISOString();
  await evaluateWeatherNotification(rows,station).catch(()=>console.warn('[Notifications] Weather evaluation unavailable'));
  return inserted;
}

let timer: ReturnType<typeof setInterval> | undefined;
let busy = false;

async function run() {
  if (busy) return;
  busy = true;
  weatherPoller.lastRunAt = new Date().toISOString();
  try {
    const inserted = await pollWeatherOnce();
    if (weatherPoller.lastError) console.warn(`[Weather] ${weatherPoller.lastError}`);
    if (inserted) console.log(`[Weather] Stored ${inserted} new observation(s)`);
  } catch (error) {
    weatherPoller.lastError = (error as Error).message;
    console.warn(`[Weather] Poll failed: ${weatherPoller.lastError}`);
  } finally {
    busy = false;
  }
}

/** Runs a poll now (after the station changed); skipped while one is running or without the poller. */
export function pollSoon() {
  if (timer) void run();
}

export function startWeatherPoller(intervalMs = POLL_INTERVAL_MS) {
  if (!process.env.CWA_API_KEY) {
    weatherPoller.lastError = '後端未設定 CWA_API_KEY，戶外觀測不會存進資料庫';
    console.warn(`[Weather] ${weatherPoller.lastError}`);
    return;
  }
  if (timer) return;
  console.log(`[Weather] Storing CWA observations of the configured station every ${intervalMs / 60000} min`);
  weatherPoller.running = true;
  timer = setInterval(run, intervalMs);
  void run();
}
