// Automatic dryness detection: when wet clothes were hung, when they are dry (two stages), and when
// they were taken down. Pure functions, no database; dryWatch.ts reads the readings and writes the
// results. The rules and every threshold are explained in docs/DRY-DETECTION.md and come from
// clothes_predict/scripts/dry_detection.py (experiment D) and detect_sessions.py; a change here must
// be made there too. app/tests/dryDetection.test.ts checks that both give the same trigger times on
// the recorded sessions in clothes_predict/data.
//
// Everything works on one row per minute (Bucket). Positions, not clock minutes, count for windows
// ("the last 30 rows"), exactly as in the Python experiment; a minute without a reading is simply
// missing.
import { ADS_INPUT_OHM, type Divider } from './resistance';

// ===== Thresholds (names as in dry_detection.py / detect_sessions.py) =====
export const SMOOTH = 5;              // rows in the running median before anything else
export const WIN = 30;                // rows in a slope window (one per minute → 30 minutes)
export const HOLD = 10;               // a condition must hold this many rows in a row
export const MIN_H = 1;               // no verdict in the first hour of watching
export const MIN_LOSS_G = 10;         // A: lost at least this much water
export const REL_RATE = 0.03;         // A: losing less than 3 % of what was lost, per hour
export const TOUCH_FLAT = 0.10;       // stage 2: touch slope ≤ 10 % of its drop per hour
export const TOUCH_MIN_DROP = 2000;
export const MIN_PEAK = 3;            // B: the clothes did lose at least 3 g/h at some point
export const SKIP_PEAK_MIN = 60;      // B: dripping in the first 60 rows does not count as the peak
export const DECAY_K = 0.10;          // B: now losing ≤ 10 % of the peak rate
export const HX711_FAIL_BELOW = 50_000;   // a read failure, not a weight
export const HANG_JUMP = 25;          // g: a hang or a removal moves the weight at least this much
export const STEP_HOLD = 5;           // rows compared before and after a step
export const SETTLE = 3;              // rows skipped after a step (the clothes still swing)
export const STABLE_IQR = 12.7;       // g: the rows after a step are still (not a hand holding them)
export const EVENT_GAP = 15;          // rows: candidates this close are one event (the largest is kept)
export const WET_SLOPE = -2.5;        // g/h over rows 10–40 after a step: below this the clothes are wet
export const STEP_SLOPE_FROM = 10, STEP_SLOPE_TO = 40;
export const START_MATCH_MIN = 15;    // a step this close to a session's start is its hang (→ W0 known)
export const SWAP_GRACE_MIN = 60;     // steps this soon after the start belong to the hang itself

const MINUTE = 60_000, HOUR = 3_600_000;

// The ADS threshold the EKF uses for "almost dry": reading 25,500 on the old 100 kΩ circuit
// (open 25,800), as a resistance so both circuits share it (≈ 8.37 MΩ; data.ADS_DRY_OHM).
const parallel = (a: number, b: number) => a * b / (a + b);
export const ADS_DRY_OHM = parallel(100_000, ADS_INPUT_OHM) * 25_500 / (25_800 - 25_500);

// Resistance without resistance.ts's 97 % cut: Infinity only at the open reading itself. Near open it
// is noisy, which is fine for "above 8.4 MΩ" (data.ads_ohm with clip=False).
export function countToOhmUnclipped(count: number | null, d: Divider): number {
  if (count === null) return NaN;
  if (count >= d.open_count) return Infinity;
  if (count <= 0) return 0;
  return parallel(d.divider_ohm, ADS_INPUT_OHM) * count / (d.open_count - count);
}

// ===== Small numeric helpers (numpy / pandas behaviour) =====
const finite = (v: number) => !Number.isNaN(v);

// np.median of the values that are not NaN; NaN when there are none.
export function median(values: number[]): number {
  const a = values.filter(finite).sort((x, y) => x - y);
  const n = a.length;
  if (!n) return NaN;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

// np.percentile with linear interpolation (no NaN in the input).
function percentile(values: number[], p: number): number {
  const a = [...values].sort((x, y) => x - y);
  const pos = (a.length - 1) * p / 100;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

// pandas rolling(SMOOTH, min_periods=1).median(): trailing window, NaN ignored.
export function smooth(x: number[], size = SMOOTH): number[] {
  return x.map((_, i) => median(x.slice(Math.max(0, i - size + 1), i + 1)));
}

// Theil–Sen slope per hour of rows one minute apart: the median of all pairwise slopes, so drips and
// touches do not move it. NaN with fewer than 10 values.
export function theilSen(y: number[]): number {
  const xs: number[] = [], ys: number[] = [];
  y.forEach((v, i) => { if (finite(v)) { xs.push(i / 60); ys.push(v); } });
  if (ys.length < 10) return NaN;
  const slopes: number[] = [];
  for (let i = 0; i < ys.length; i++) {
    for (let j = i + 1; j < ys.length; j++) slopes.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
  }
  return median(slopes);
}

// Slope over the WIN rows before each row (the row itself not included); NaN for the first WIN rows.
export function rollingSlope(x: number[]): number[] {
  return x.map((_, k) => (k < WIN ? NaN : theilSen(x.slice(k - WIN, k))));
}

// Least-squares slope per hour (np.polyfit(..., 1)), for the 30 rows after a step.
function lineSlope(y: number[]): number {
  const n = y.length;
  const xs = y.map((_, i) => i / 60);
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (y[i] - my); sxx += (xs[i] - mx) ** 2; }
  return sxy / sxx;
}

// Index of the first row where `cond` has held for the last HOLD rows; -1 when never.
export function firstHold(cond: boolean[]): number {
  let run = 0;
  for (let i = 0; i < cond.length; i++) {
    run = cond[i] ? run + 1 : 0;
    if (run >= HOLD) return i;
  }
  return -1;
}

// ===== One row per minute =====
export interface RawReading { time: number; hx711_raw: number | null; ads1115_raw: number | null; touch_raw: number | null }
// w: grams; ohm: unclipped Ω (NaN: no reading); touch: raw (NaN: no reading). time: the minute (ms).
export interface Bucket { time: number; w: number; ohm: number; touch: number }

// Readings (sorted by time) → the median of each sensor's raw counts per minute, then converted (the
// resistance is not linear, so converting first would give another result). A minute with no usable
// weight, or whose weight cannot be converted (no calibration yet), is left out.
export function minuteBuckets(
  rows: RawReading[], toGram: (count: number, time: number) => number | null, toOhm: (count: number, time: number) => number,
): Bucket[] {
  const out: Bucket[] = [];
  let i = 0;
  while (i < rows.length) {
    const minute = Math.floor(rows[i].time / MINUTE) * MINUTE;
    const hx: number[] = [], ads: number[] = [], touch: number[] = [];
    for (; i < rows.length && Math.floor(rows[i].time / MINUTE) * MINUTE === minute; i++) {
      const r = rows[i];
      if (r.hx711_raw !== null && r.hx711_raw >= HX711_FAIL_BELOW) hx.push(r.hx711_raw);
      if (r.ads1115_raw !== null) ads.push(r.ads1115_raw);
      if (r.touch_raw !== null) touch.push(r.touch_raw);
    }
    if (!hx.length) continue;
    const w = toGram(median(hx), minute);
    if (w === null) continue;
    out.push({ time: minute, w, ohm: ads.length ? toOhm(median(ads), minute) : NaN, touch: median(touch) });
  }
  return out;
}

// ===== Steps: hang, removal, swap (detect_sessions.py) =====
export type StepKind = 'wet' | 'removed' | 'dry_hang';
// k: row index; slope: g/h over rows k+10…k+40 (NaN when fewer than 11 rows are there yet);
// complete: all 30 of those rows exist, so the kind is final.
export interface StepEvent { k: number; time: number; jump: number; slope: number; complete: boolean; kind: StepKind | null }

export function stepKind(jump: number, slope: number): StepKind | null {
  if (Number.isNaN(slope)) return null;
  if (slope < WET_SLOPE) return 'wet';            // the direction does not matter: a swap can make it lighter
  return jump < 0 ? 'removed' : 'dry_hang';
}

export function stepEvents(buckets: Bucket[]): StepEvent[] {
  const w = buckets.map((b) => b.w);
  const cands: [number, number][] = [];
  for (let k = 2; k < w.length - SETTLE - STEP_HOLD; k++) {
    const before = median(w.slice(Math.max(0, k - STEP_HOLD), k));
    const after = w.slice(k + SETTLE, k + SETTLE + STEP_HOLD);
    const jump = median(after) - before;
    if (Math.abs(jump) > HANG_JUMP && percentile(after, 75) - percentile(after, 25) < STABLE_IQR) cands.push([k, jump]);
  }
  const events: [number, number][] = [];
  for (const [k, jump] of cands) {
    const last = events[events.length - 1];
    if (last && k - last[0] <= EVENT_GAP) {
      if (Math.abs(jump) > Math.abs(last[1])) events[events.length - 1] = [k, jump];
    } else events.push([k, jump]);
  }
  return events.map(([k, jump]) => {
    const seg = w.slice(k + STEP_SLOPE_FROM, k + STEP_SLOPE_TO);
    const slope = seg.length > 10 ? lineSlope(seg) : NaN;
    return { k, time: buckets[k].time, jump, slope, complete: seg.length === STEP_SLOPE_TO - STEP_SLOPE_FROM, kind: stepKind(jump, slope) };
  });
}

// ===== Dryness (dry_detection.py) =====
export type DryMode = 'A' | 'B';
// Row indexes into the frame; -1 when it has not happened.
export interface DryStages { stage1: number; rDry: number; tFlat: number; stage2: number; rUsable: boolean }

const cond = (n: number, f: (i: number) => boolean) => Array.from({ length: n }, (_, i) => f(i));

// A: the start weight W0 is known (rows 3–7 of the frame are right after the hang).
function stage1A(frame: Bucket[], after: boolean[]): number {
  const w = smooth(frame.map((b) => b.w));
  const w0 = median(w.slice(3, 8));
  const rate = rollingSlope(w).map((v) => -v);
  return firstHold(cond(frame.length, (i) => {
    const loss = w0 - w[i];
    return after[i] && loss >= MIN_LOSS_G && rate[i] <= REL_RATE * loss;
  }));
}

// B: no start weight. The current loss rate has fallen to DECAY_K of the highest rate seen (a 30-row
// median, ignoring the first SKIP_PEAK_MIN rows of dripping), and that peak shows wet clothes.
function stage1B(frame: Bucket[], after: boolean[]): number {
  const rate = rollingSlope(smooth(frame.map((b) => b.w))).map((v, i) => (i < WIN ? NaN : -v));
  let peak = 0;
  const peaks = rate.map((_, i) => {
    const ref = i < SKIP_PEAK_MIN ? NaN : rollingMedian(rate, i, 30, 10);
    if (finite(ref)) peak = Math.max(peak, ref);
    return peak;
  });
  return firstHold(cond(frame.length, (i) => after[i] && peaks[i] >= MIN_PEAK && rate[i] <= DECAY_K * peaks[i]));
}

// pandas rolling(size, min_periods).median() at row i.
function rollingMedian(x: number[], i: number, size: number, minPeriods: number): number {
  const window = x.slice(Math.max(0, i - size + 1), i + 1).filter(finite);
  return window.length >= minPeriods ? median(window) : NaN;
}

// numpy's quirk kept on purpose: a missing reading counts as 1 Ω here, open as 1e9 Ω.
function logOhmForBaseline(ohm: number): number {
  const v = Number.isNaN(ohm) ? 0 : ohm === Infinity ? 1e9 : ohm;
  return Math.log10(Math.min(Math.max(v, 1), 1e9));
}

// frame: the rows from the start of watching (A: the hang minute; B: the session start) up to now.
// stage1At: the row of a stage 1 already recorded, which stage 2 then builds on.
export function dryStages(frame: Bucket[], mode: DryMode, stage1At: number | null = null): DryStages {
  const none = { stage1: -1, rDry: -1, tFlat: -1, stage2: -1, rUsable: false };
  if (!frame.length) return none;
  const t0 = frame[0].time;
  const after = frame.map((b) => b.time - t0 >= MIN_H * HOUR);
  const computed = mode === 'A' ? stage1A(frame, after) : stage1B(frame, after);
  const stage1 = stage1At !== null && stage1At >= 0 ? stage1At : computed;

  // Resistance: unusable when it is already at the threshold right after the hang (rows 3–12).
  const base = frame.slice(3, 13).map((b) => logOhmForBaseline(b.ohm));
  const rUsable = base.length > 0 && median(base) < Math.log10(ADS_DRY_OHM);
  const rDry = rUsable ? firstHold(cond(frame.length, (i) => after[i] && frame[i].ohm >= ADS_DRY_OHM)) : -1;

  // Touch: steady after stage 1, relative to its own drop since the hang.
  let tFlat = -1;
  if (stage1 >= 0) {
    const touch = smooth(frame.map((b) => b.touch));
    const touch0 = median(touch.slice(3, 13));
    const slope = rollingSlope(touch);
    const tStage1 = frame[stage1].time;
    tFlat = firstHold(cond(frame.length, (i) => {
      const drop = touch0 - touch[i];
      return after[i] && frame[i].time >= tStage1 && Math.abs(slope[i]) <= TOUCH_FLAT * Math.max(Math.abs(drop), TOUCH_MIN_DROP);
    }));
  }
  const confirm = [rDry, tFlat].filter((i) => i >= 0);
  const stage2 = stage1 >= 0 && confirm.length ? Math.max(stage1, Math.min(...confirm)) : -1;
  return { stage1, rDry, tFlat, stage2, rUsable };
}

// ===== What dryWatch does with one clip =====

// Idle clip: the first confirmed wet hang after `notBefore` (ms), or null.
export function findAutoStart(buckets: Bucket[], notBefore: number): StepEvent | null {
  return stepEvents(buckets).find((e) => e.complete && e.kind === 'wet' && e.time > notBefore) ?? null;
}

// Idle clip: something heavy was hung after `notBefore` (ms) but the 40 minutes that tell wet from dry
// have not passed yet (the first such step: it is the hang, later ones are the clothes settling), or null.
// A hang taken off again (later steps bring the weight back to within HANG_JUMP of where it was before;
// a smaller drop is the clothes being moved or wrung) is no longer pending. Shown as 確認中 on the home page.
export function findPendingHang(buckets: Bucket[], notBefore: number): StepEvent | null {
  const events = stepEvents(buckets).filter((e) => e.time > notBefore);
  const takenOff = (i: number) => {
    let added = events[i].jump;
    return events.slice(i + 1).some((later) => (added += later.jump) < HANG_JUMP);
  };
  return events.find((e, i) => !e.complete && e.jump > 0 && !takenOff(i)) ?? null;
}

export interface ActiveSession { started_at: number; stage1_at: number | null; stage2_at: number | null }
export interface ActiveVerdict {
  mode: DryMode;
  stage1_at: number | null;     // the minute stage 1 first held (the recorded one when there is one)
  stage2_at: number | null;
  // A confirmed end: the clothes were taken down, or the next wet clothes were hung (swap).
  end: { time: number; kind: 'removed' | 'wet' } | null;
}

// Active session. buckets: from a while before started_at (to see the hang) up to now.
export function evaluateActive(buckets: Bucket[], s: ActiveSession): ActiveVerdict {
  const events = stepEvents(buckets);
  // The hang: the step closest to the start, within START_MATCH_MIN.
  let hang: StepEvent | null = null;
  for (const e of events) {
    if (Math.abs(e.time - s.started_at) <= START_MATCH_MIN * MINUTE
      && (!hang || Math.abs(e.time - s.started_at) < Math.abs(hang.time - s.started_at))) hang = e;
  }
  const from = hang ? hang.time : s.started_at;
  // The first later step that ends the session, or may (not confirmed yet): the rows from it on are
  // left out, so an empty hook is never read as dry clothes.
  const graceEnd = Math.max(from, s.started_at) + SWAP_GRACE_MIN * MINUTE;
  const stop = events.find((e) => e.time > graceEnd && (!e.complete || e.kind === 'wet' || e.kind === 'removed')) ?? null;
  const frame = buckets.filter((b) => b.time >= from && (!stop || b.time < stop.time));
  const mode: DryMode = hang && frame.length >= 8 && frame[7].time - frame[0].time <= START_MATCH_MIN * MINUTE ? 'A' : 'B';

  const known = s.stage1_at === null ? null : frame.findIndex((b) => b.time >= s.stage1_at!);
  const st = dryStages(frame, mode, known === null || known < 0 ? null : known);
  const at = (i: number) => (i >= 0 ? frame[i].time : null);
  return {
    mode,
    stage1_at: s.stage1_at ?? at(st.stage1),
    stage2_at: s.stage2_at ?? at(st.stage2),
    end: stop && stop.complete ? { time: stop.time, kind: stop.kind as 'removed' | 'wet' } : null,
  };
}
