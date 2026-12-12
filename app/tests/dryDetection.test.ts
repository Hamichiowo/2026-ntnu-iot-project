// The dryness detection must give the same answers as the experiment it comes from
// (clothes_predict/scripts/dry_detection.py and detect_sessions.py), on the recorded sessions in
// clothes_predict/data. The expected values are printed by
//   uv run python scripts/dry_detection.py --expected
//   uv run python scripts/detect_sessions.py --expected
// and must be refreshed here whenever a threshold changes on both sides.
import { describe, expect, it } from 'bun:test';
import {
  type Bucket, type RawReading, countToOhmUnclipped, dryStages, evaluateActive, findAutoStart, findPendingHang, minuteBuckets,
  rollingSlope, smooth, stepEvents, theilSen,
} from '../src/services/clothes/dryDetection';
import { CPG, NEW_DIVIDER as NEW, OLD_DIVIDER as OLD, TARE, minuteLabel, readings, taipei } from './recorded';

const MIN = 60_000;

const buckets = (rows: RawReading[], divider = NEW) =>
  minuteBuckets(rows, (count) => (count - TARE) / CPG, (count) => countToOhmUnclipped(count, divider));

// data.SESSIONS; the end minute is included as a whole (pandas' partial string slicing).
const SESSIONS = [
  ['S1_1114', 'clothes_rag_drying_20261114.csv', '2026-11-14 01:44', '2026-11-14 15:20'],
  ['S2_1115', 'clothes_raw_20261115-0101_20261115-1225.csv', '2026-11-15 01:06', '2026-11-15 12:19'],
  ['S3_1117a', 'clothes_raw_20261117-0119_20261117-2030.csv', '2026-11-17 01:34', '2026-11-17 18:49'],
  ['S4_1117b', 'clothes_raw_20261117-2025_20261118-0523.csv', '2026-11-17 20:40', '2026-11-18 05:23'],
  ['S5_1119', 'clothes_raw_20261119-2303_20261120-0257.csv', '2026-11-19 23:10', '2026-11-20 02:57'],
  ['S6_1123', 'clothes_raw_20261123-0007_20261123-1043.csv', '2026-11-23 00:10', '2026-11-23 10:43'],
  ['S7_1126', 'clothes_raw_20261126-1405_20261127-0751.csv', '2026-11-26 14:15', '2026-11-27 07:51'],
  ['S8_1130', 'clothes_raw_20261130-0157_20261130-1320.csv', '2026-11-30 01:58', '2026-11-30 13:20'],
  ['S9_1201a', 'clothes_raw_20261201-0210_20261201-2154.csv', '2026-12-01 02:18', '2026-12-01 21:54'],
  ['S10_1201b', 'clothes_raw_20261201-2158_20261202-1709.csv', '2026-12-01 22:09', '2026-12-02 17:09'],
] as const;

function sessionFrame(file: string, start: string, end: string): Bucket[] {
  const from = taipei(start), to = taipei(end) + MIN;
  return buckets(readings(file).filter((r) => r.time >= from && r.time < to), from < Date.parse(NEW.since) ? OLD : NEW);
}

// dry_detection.py --expected: minutes after the session start; null = never.
const EXPECTED_STAGES: Record<string, Record<'stage1' | 'r_dry' | 't_flat' | 'stage2' | 'no_w0', number | null>> = {
  S1_1114: { stage1: 655, r_dry: 745, t_flat: 728, stage2: 728, no_w0: 657 },
  S2_1115: { stage1: 324, r_dry: 243, t_flat: 404, stage2: 324, no_w0: 321 },
  S3_1117a: { stage1: 803, r_dry: 757, t_flat: null, stage2: 803, no_w0: 880 },
  S4_1117b: { stage1: 350, r_dry: 323, t_flat: 515, stage2: 350, no_w0: 349 },
  S5_1119: { stage1: null, r_dry: 151, t_flat: null, stage2: null, no_w0: 194 },
  S6_1123: { stage1: 504, r_dry: 477, t_flat: 571, stage2: 504, no_w0: 544 },
  S7_1126: { stage1: 656, r_dry: 874, t_flat: 674, stage2: 674, no_w0: 654 },
  S8_1130: { stage1: 487, r_dry: 480, t_flat: null, stage2: 487, no_w0: 493 },
  S9_1201a: { stage1: 239, r_dry: 168, t_flat: 291, stage2: 239, no_w0: 213 },
  S10_1201b: { stage1: 670, r_dry: 786, t_flat: 863, stage2: 786, no_w0: 548 },
};

// detect_sessions.py --expected: [Taipei minute, jump g, slope g/h over rows 10–40 (null: too few rows)].
const EXPECTED_STEPS: Record<string, [string, number, number | null][]> = {
  'clothes_rag_drying_20261114.csv': [['2026-11-14 01:21', 75.947, -74.732], ['2026-11-14 01:39', -32.867, -5.738], ['2026-11-14 15:23', -98.613, 4.691]],
  'clothes_raw_20261115-0101_20261115-1225.csv': [['2026-11-15 01:06', 265.78, -15.365]],
  'clothes_raw_20261117-0119_20261117-2030.csv': [['2026-11-17 01:28', -109.472, -3.956]],
  'clothes_raw_20261117-2025_20261118-0523.csv': [['2026-11-17 20:39', 133.43, -4.639]],
  'clothes_raw_20261119-2303_20261120-0257.csv': [['2026-11-19 23:06', 262.944, -25.635]],
  'clothes_raw_20261123-0007_20261123-1043.csv': [['2026-11-23 00:09', 67.461, -9.6]],
  'clothes_raw_20261126-1405_20261127-0751.csv': [['2026-11-26 14:12', 334.298, -114.144]],
  'clothes_raw_20261130-0157_20261130-1320.csv': [],
  'clothes_raw_20261201-0210_20261201-2154.csv': [['2026-12-01 02:15', 183.135, -25.784]],
  'clothes_raw_20261201-2158_20261202-1709.csv': [['2026-12-01 22:05', 292.393, -127.628]],
};

const minutesAfter = (frame: Bucket[], i: number) => (i < 0 ? null : Math.round((frame[i].time - frame[0].time) / MIN));

describe('Dryness detection matches the Python experiment (dry_detection.py)', () => {
  for (const [id, file, start, end] of SESSIONS) {
    it(`${id}: stage 1 (A and B), resistance, touch and stage 2 trigger at the same minute`, () => {
      const frame = sessionFrame(file, start, end);
      const a = dryStages(frame, 'A');
      const b = dryStages(frame, 'B');
      const exp = EXPECTED_STAGES[id];
      expect({
        stage1: minutesAfter(frame, a.stage1), r_dry: minutesAfter(frame, a.rDry), t_flat: minutesAfter(frame, a.tFlat),
        stage2: minutesAfter(frame, a.stage2), no_w0: minutesAfter(frame, b.stage1),
      }).toEqual(exp);
    });
  }
});

describe('Hang and removal steps match detect_sessions.py', () => {
  for (const [file, expected] of Object.entries(EXPECTED_STEPS)) {
    it(file, () => {
      const got = stepEvents(buckets(readings(file)));
      expect(got.map((e) => minuteLabel(e.time))).toEqual(expected.map((e) => e[0]));
      got.forEach((e, i) => {
        expect(e.jump).toBeCloseTo(expected[i][1], 2);
        if (expected[i][2] === null) expect(e.slope).toBeNaN(); else expect(e.slope).toBeCloseTo(expected[i][2]!, 2);
      });
    });
  }
});

describe('確認中 (a hang not confirmed yet)', () => {
  const M = 60_000;
  // 30 empty minutes, then the given weight per minute.
  const buckets = (minutes: number, after: (i: number) => number): Bucket[] =>
    [...Array(30).fill(0), ...Array.from({ length: minutes }, (_, i) => after(i))]
      .map((w, i) => ({ time: i * M, w: w + (i % 2) * 0.3, ohm: NaN, touch: NaN }));
  const wet = (i: number) => 300 - (i * 20) / 60;
  it('is pending a few minutes after the hang, until the 40 minutes decide', () => {
    expect(findPendingHang(buckets(4, wet), -1)).toBeNull();
    expect(findPendingHang(buckets(10, wet), -1)).not.toBeNull();
    expect(findPendingHang(buckets(45, () => 300), -1)).toBeNull();     // dry clothes: decided, nothing to confirm
  });
  it('is no longer pending once the clothes are taken off again', () => {
    expect(findPendingHang(buckets(20, wet), -1)).not.toBeNull();
    expect(findPendingHang(buckets(30, (i) => (i < 20 ? wet(i) : 0)), -1)).toBeNull();
    expect(findPendingHang(buckets(30, (i) => (i < 20 ? 300 : 0)), -1)).toBeNull();
    // moved or wrung: lighter, but still well above the empty clip
    expect(findPendingHang(buckets(30, (i) => (i < 20 ? wet(i) : 200)), -1)).not.toBeNull();
  });
  it('is pending again for the next hang after a removal', () => {
    expect(findPendingHang(buckets(45, (i) => (i < 15 ? 300 : i < 30 ? 0 : 250)), -1)?.time).toBeGreaterThan(45 * M);
  });
});

describe('Numeric helpers', () => {
  it('Theil–Sen ignores a single outlier and needs ten values', () => {
    const line = Array.from({ length: 30 }, (_, i) => 100 - i / 60 * 6);   // −6 g/h
    expect(theilSen(line)).toBeCloseTo(-6, 9);
    expect(theilSen(line.map((v, i) => (i === 12 ? v + 40 : v)))).toBeCloseTo(-6, 9);
    expect(theilSen(line.slice(0, 9))).toBeNaN();
    expect(theilSen([...line.slice(0, 9), NaN, NaN])).toBeNaN();
    expect(rollingSlope(line).slice(0, 30).every(Number.isNaN)).toBe(true);
  });
  it('smooths with a trailing median that skips missing values', () => {
    expect(smooth([1, 9, 2, NaN, 3, 100])).toEqual([1, 5, 2, 2, 2.5, 6]);
    expect(smooth([NaN])).toEqual([NaN]);
  });
  it('leaves out read failures and minutes without weight', () => {
    const rows: RawReading[] = [
      { time: 0, hx711_raw: 120_000, ads1115_raw: 100, touch_raw: 1 },
      { time: 20_000, hx711_raw: 10, ads1115_raw: null, touch_raw: 3 },        // read failure
      { time: 40_000, hx711_raw: 120_002, ads1115_raw: 300, touch_raw: null },
      { time: 60_000, hx711_raw: null, ads1115_raw: 5, touch_raw: 5 },          // no weight → no row
    ];
    const got = minuteBuckets(rows, (c) => c - 120_000, (c) => c);
    expect(got).toEqual([{ time: 0, w: 1, ohm: 200, touch: 2 }]);
    expect(minuteBuckets(rows, () => null, (c) => c)).toEqual([]);                // no calibration yet
  });
  it('keeps the unclipped resistance up to the open reading', () => {
    expect(countToOhmUnclipped(22_740, NEW)).toBe(Infinity);
    expect(countToOhmUnclipped(22_500, NEW)).toBeGreaterThan(8e7);
    expect(countToOhmUnclipped(0, NEW)).toBe(0);
    expect(countToOhmUnclipped(null, NEW)).toBeNaN();
  });
});

describe('What the watcher decides on a recorded day', () => {
  // S1: wet rag hung 01:21, a second step 01:39 while it still drips, taken down 15:23.
  const all = buckets(readings('clothes_rag_drying_20261114.csv'), OLD);
  const upTo = (label: string) => all.filter((b) => b.time <= taipei(label));

  it('starts only once the hang is confirmed wet, 40 minutes later, back-dated to the step', () => {
    expect(findAutoStart(upTo('2026-11-14 01:59'), 0)).toBeNull();
    const start = findAutoStart(upTo('2026-11-14 02:01'), 0);
    expect(start && minuteLabel(start.time)).toBe('2026-11-14 01:21');
    expect(findAutoStart(upTo('2026-11-14 03:00'), taipei('2026-11-14 01:21'))?.time).toBe(taipei('2026-11-14 01:39'));
  });

  it('uses the start weight, reaches both stages, then ends when the rag is taken down', () => {
    const s = { started_at: taipei('2026-11-14 01:21'), stage1_at: null, stage2_at: null };
    const early = evaluateActive(upTo('2026-11-14 06:00'), s);
    expect(early).toEqual({ mode: 'A', stage1_at: null, stage2_at: null, end: null });

    const done = evaluateActive(all, s);
    expect(done.mode).toBe('A');
    expect(done.stage1_at).not.toBeNull();
    expect(done.stage2_at!).toBeGreaterThanOrEqual(done.stage1_at!);
    expect(done.stage2_at!).toBeLessThan(taipei('2026-11-14 15:23'));
    expect(done.end).toEqual({ time: taipei('2026-11-14 15:23'), kind: 'removed' });

    // Until the removal is confirmed, the rows after the step are left out and nothing ends.
    const pending = evaluateActive(upTo('2026-11-14 15:40'), s);
    expect(pending.end).toBeNull();
    expect(pending.stage1_at).toBe(done.stage1_at);
  });

  it('keeps a recorded stage and falls back to B without a hang near the start', () => {
    const s = { started_at: taipei('2026-11-14 03:00'), stage1_at: null, stage2_at: null };
    expect(evaluateActive(all.filter((b) => b.time >= taipei('2026-11-14 02:30')), s).mode).toBe('B');
    const recorded = { started_at: taipei('2026-11-14 01:21'), stage1_at: taipei('2026-11-14 05:00'), stage2_at: null };
    expect(evaluateActive(upTo('2026-11-14 06:00'), recorded).stage1_at).toBe(taipei('2026-11-14 05:00'));
  });

  it('ends a session when the next wet clothes are hung (S3 swap)', () => {
    const s3 = buckets(readings('clothes_raw_20261117-0119_20261117-2030.csv'), OLD);
    // Pretend a session had started long before the swap at 01:28.
    const shifted = s3.filter((b) => b.time <= taipei('2026-11-17 02:30'));
    const v = evaluateActive(shifted, { started_at: taipei('2026-11-17 00:00'), stage1_at: null, stage2_at: null });
    expect(v.end).toEqual({ time: taipei('2026-11-17 01:28'), kind: 'wet' });
  });
});
