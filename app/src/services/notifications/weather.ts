import type { StationSetting, WeatherRow } from '../../db/repositories/weather.repo';
import { requireSql } from '../../db/client';
import { recordAppWeather } from '../../db/repositories/notifications.repo';
import { loadTownshipForecast, type ForecastSlot } from '../weather/forecast.client';
import { pushConfigured } from './fcm';
import { recordLineWeather, type LineWeatherVerdict } from '../../db/repositories/line-delivery.repo';
const MINUTE = 60000;
const time = (value: string | Date) => typeof value === 'string' ? Date.parse(value) : value.getTime();
export function suitableWeather(rows: WeatherRow[], forecast: ForecastSlot[], now: number): boolean {
  const hour = new Date(now + 8 * 3600000).getUTCHours();
  if (hour < 8 || hour >= 18) return false;
  const fresh = rows.filter(r => { const age=now-time(r.observed_at);return age>=-MINUTE && age<=(r.dataset==='O-A0001-001'?70:20)*MINUTE; });
  const air = [...fresh].filter(r=>r.temp!=null&&r.hum!=null).sort((a,b)=>time(b.observed_at)-time(a.observed_at))[0];
  // Hourly air data may be older, but stale rainfall cannot establish that it is dry now.
  const rain = [...fresh].filter(r=>r.rain_1h_mm!=null && now-time(r.observed_at)<=20*MINUTE)
    .sort((a,b)=>time(b.observed_at)-time(a.observed_at))[0];
  if (!air || !rain || air.temp==null || air.hum==null || !Number.isFinite(air.temp) || !Number.isFinite(air.hum)
      || air.temp < -20 || air.temp > 60 || air.hum < 0 || air.hum > 100 || rain.rain_1h_mm!==0 || /雨|雷|雪/.test(air.weather??'')) return false;
  const vpd=0.6108*Math.exp(17.27*air.temp/(air.temp+237.3))*(1-air.hum/100);
  if (vpd<1) return false;
  const until=now+3*3600000;
  let covered=now;
  for (const slot of [...forecast].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))) {
    const start=Date.parse(slot.start),end=Date.parse(slot.end);
    if (end<=covered || start>=until) continue;
    if (!Number.isFinite(start)||!Number.isFinite(end)||start>covered||slot.rain_probability==null
        || !Number.isFinite(slot.rain_probability)||slot.rain_probability<0||slot.rain_probability>=50) return false;
    covered=end;
    if (covered>=until) return true;
  }
  return false;
}
export async function evaluateWeatherNotification(rows: WeatherRow[], station: StationSetting | null) {
  const now=Date.now(),day=new Date(now+8*3600000).toISOString().slice(0,10);
  const subscribers=await requireSql()`SELECT 1 FROM app_notification_devices d JOIN users u ON u.id=d.user_id
    JOIN app_notification_preferences p ON p.user_id=d.user_id WHERE d.enabled AND NOT u.disabled AND p.enabled AND p.weather_enabled LIMIT 1`;
  const lineSubscribers = await requireSql()`SELECT 1 FROM user_line_connections l JOIN users u ON u.id=l.user_id
    WHERE l.enabled AND l.weather_enabled AND l.recipient_id IS NOT NULL AND NOT u.disabled LIMIT 1`;
  if ((!subscribers.length && !lineSubscribers.length) || !station?.county || !station.town) {
    await recordAppWeather(null,day); await recordLineWeather(null,day); return;
  }
  try {
    const forecast=await loadTownshipForecast(station.county,station.town);
    const selected = rows.filter(r=>r.station_id===station.station_id);
    const verdict = lineWeatherVerdict(selected,forecast.slots,now);
    await recordAppWeather(pushConfigured() ? verdict : null,day);
    await recordLineWeather(verdict,day);
  } catch { await recordAppWeather(null,day); await recordLineWeather(null,day); }
}

// Unknown/stale data and nighttime are not "unsuitable" notifications.
export function lineWeatherVerdict(rows: WeatherRow[], forecast: ForecastSlot[], now: number): LineWeatherVerdict {
  const hour = new Date(now+8*3600000).getUTCHours();
  if (hour<8 || hour>=18) return null;
  const fresh = rows.filter(r => now-time(r.observed_at)>=-MINUTE &&
    now-time(r.observed_at)<=(r.dataset==='O-A0001-001'?70:20)*MINUTE);
  const air = fresh.filter(r => r.temp!=null && r.hum!=null).sort((a,b)=>time(b.observed_at)-time(a.observed_at))[0];
  const rain = fresh.filter(r=>r.rain_1h_mm!=null && now-time(r.observed_at)<=20*MINUTE)
    .sort((a,b)=>time(b.observed_at)-time(a.observed_at))[0];
  if (!air || !rain || air.temp==null || air.hum==null || !Number.isFinite(air.temp) || !Number.isFinite(air.hum)
    || air.temp< -20 || air.temp>60 || air.hum<0 || air.hum>100 || !Number.isFinite(rain.rain_1h_mm)
    || (rain.rain_1h_mm ?? -1)<0) return null;
  let covered=now;
  const until=now+3*3600000;
  for (const slot of [...forecast].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))) {
    const start=Date.parse(slot.start), end=Date.parse(slot.end);
    if (!Number.isFinite(start)||!Number.isFinite(end)) return null;
    if (end<=covered || start>=until) continue;
    if (start>covered || slot.rain_probability==null || !Number.isFinite(slot.rain_probability)
      || slot.rain_probability<0 || slot.rain_probability>100) return null;
    covered=end;
    if (covered>=until) return suitableWeather(rows,forecast,now) ? 'suitable' : 'unsuitable';
  }
  return null;
}
