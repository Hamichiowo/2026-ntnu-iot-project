// What the overview says about the day: when it may rain, the time of day for the sky, the earliest /
// latest around a drying time, and a rough drying time before there is a prediction.
// Pure functions of the values they are given; the page (OverviewView.vue) feeds them the live data.
import { DAY_MS, TAIPEI_MS, clock } from './format';

// ----- rain
/** A 3-hour forecast slot at or above this chance counts as 可能下雨. */
export const RAIN_CHANCE = 50;
export interface RainSlot { start: number; end: number; chance: number | null }
/** now: the rain has started (observed: the station measured it, else the forecast slot running now). */
export interface Rain { at: number; now: boolean; observed: boolean }

/** Start of the next Taipei day after `t`. */
export const endOfDay = (t: number) => Math.floor((t + TAIPEI_MS) / DAY_MS) * DAY_MS + DAY_MS - TAIPEI_MS;

/**
 * The first rain still to come today (Taipei): raining now (the station's last hour), else the first
 * forecast slot of the rest of the day with a chance ≥ RAIN_CHANCE, from its start (or now, when it
 * has started). null when no rain is expected for the rest of today.
 */
export function rainToday(slots: RainSlot[], now: number, rainingNow: boolean): Rain | null {
  if (rainingNow) return { at: now, now: true, observed: true };
  const until = endOfDay(now);
  const slot = slots.find((s) => s.end > now && s.start < until && (s.chance ?? 0) >= RAIN_CHANCE);
  return slot ? { at: Math.max(slot.start, now), now: slot.start <= now, observed: false } : null;
}

/** 外面正在下雨 / 現在可能下雨 / 17 點可能下雨 */
export function rainTitle(r: Rain): string {
  return r.observed ? '外面正在下雨' : r.now ? '現在可能下雨' : `${hourText(r.at)}可能下雨`;
}

/** 17 點 on the hour, 17:30 otherwise. */
export function hourText(t: number): string {
  const c = clock(t);
  return c.endsWith(':00') ? `${Number(c.slice(0, 2))} 點` : c;
}

// ----- sky
export type DayPart = 'dawn' | 'day' | 'dusk' | 'night';
export function dayPart(t: number): DayPart {
  const h = ((t + TAIPEI_MS) % DAY_MS) / 3_600_000;
  return h >= 5 && h < 7 ? 'dawn' : h >= 7 && h < 16.5 ? 'day' : h >= 16.5 && h < 18.5 ? 'dusk' : 'night';
}
// ----- earliest / latest around a drying time, from how far past estimates were off
export interface ErrorRatios { low: number; high: number }
/**
 * actual ÷ estimated minutes of past dry records: the 20th and 80th percentile, widened so the range
 * always contains the drying time itself (low ≤ 1 ≤ high). Needs at least 3 records; null otherwise.
 */
export function errorRatios(pairs: { estimated: number; actual: number }[]): ErrorRatios | null {
  const r = pairs.filter((p) => p.estimated > 0 && p.actual > 0).map((p) => p.actual / p.estimated).sort((a, b) => a - b);
  if (r.length < 3) return null;
  const at = (q: number) => {
    const i = (r.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return r[lo] + (r[hi] - r[lo]) * (i - lo);
  };
  return { low: Math.min(1, at(0.2)), high: Math.max(1, at(0.8)) };
}
/**
 * The ratios applied to the time still to go, so the range narrows as the clothes get drier.
 * null once the drying time has passed.
 */
export function etaRange(eta: number, now: number, ratios: ErrorRatios): { low: number; high: number } | null {
  const left = eta - now;
  if (left <= 0) return null;
  return { low: Math.round(now + left * ratios.low), high: Math.round(now + left * ratios.high) };
}

// ----- a rough drying time before there is a prediction
export interface Rough { low: number; mid: number; high: number }
/**
 * From how long past clothes took (minutes of the 'dry' records): the 20th, 50th and 80th percentile.
 * Needs at least 3 records; null otherwise (there is nothing honest to show yet).
 */
export function roughMinutes(dryMinutes: number[]): Rough | null {
  const m = dryMinutes.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (m.length < 3) return null;
  const at = (p: number) => {
    const i = (m.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return Math.round(m[lo] + (m[hi] - m[lo]) * (i - lo));
  };
  return { low: at(0.2), mid: at(0.5), high: at(0.8) };
}
