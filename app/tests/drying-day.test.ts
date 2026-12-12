import { describe, expect, it } from 'bun:test';
// Pure front-end module (no Vue), tested here because the web app has no test runner.
import { airLevel, dayPart, emptyMood, errorRatios, etaRange, rainTitle, endOfDay, hourText, partOfDayText, rainToday, roughMinutes } from '../../web/src/utils/dryingDay';

const T = (s: string) => Date.parse(`${s}+08:00`);
describe('dryingDay', () => {
  it('air level by VPD', () => {
    expect(airLevel(30, 50)).toBe(2);   // 2.12 kPa
    expect(airLevel(22, 78)).toBe(1);   // 0.58 kPa
    expect(airLevel(18, 90)).toBe(0);   // 0.21 kPa
    expect(airLevel(25, 75)).toBe(1);   // 0.79 kPa
    expect(airLevel(null, 50)).toBeNull();
  });
  it('moods', () => {
    expect(emptyMood(30, 50, true)).toBe('bad');
    expect(emptyMood(30, 50, false)).toBe('good');
    expect(emptyMood(18, 90, false)).toBe('bad');
    expect(emptyMood(null, 50, false)).toBeNull();
  });
  it('rain today', () => {
    const now = T('2026-12-11T14:10:00');
    const slots = [
      { start: T('2026-12-11T12:00:00'), end: T('2026-12-11T15:00:00'), chance: 20 },
      { start: T('2026-12-11T15:00:00'), end: T('2026-12-11T18:00:00'), chance: 30 },
      { start: T('2026-12-11T18:00:00'), end: T('2026-12-11T21:00:00'), chance: 60 },
      { start: T('2026-12-12T00:00:00'), end: T('2026-12-12T03:00:00'), chance: 90 },
    ];
    expect(rainToday(slots, now, false)).toEqual({ at: T('2026-12-11T18:00:00'), now: false, observed: false });
    expect(rainTitle(rainToday(slots, now, false)!)).toBe('18 點可能下雨');
    expect(rainToday(slots, T('2026-12-11T19:00:00'), false)).toEqual({ at: T('2026-12-11T19:00:00'), now: true, observed: false });
    expect(rainToday(slots.slice(0, 2).concat(slots[3]), now, false)).toBeNull();
    expect(rainToday(slots, now, true)).toEqual({ at: now, now: true, observed: true });
    expect(rainTitle(rainToday(slots, now, true)!)).toBe('外面正在下雨');
    expect(endOfDay(now)).toBe(T('2026-12-12T00:00:00'));
    expect(hourText(T('2026-12-11T17:00:00'))).toBe('17 點');
    expect(hourText(T('2026-12-11T09:30:00'))).toBe('09:30');
  });
  it('day parts and rough minutes', () => {
    expect(dayPart(T('2026-12-11T06:00:00'))).toBe('dawn');
    expect(dayPart(T('2026-12-11T17:00:00'))).toBe('dusk');
    expect(dayPart(T('2026-12-11T22:00:00'))).toBe('night');
    expect(partOfDayText(T('2026-12-11T17:30:00'), T('2026-12-11T10:00:00'))).toBe('傍晚');
    expect(partOfDayText(T('2026-12-12T09:00:00'), T('2026-12-11T20:00:00'))).toBe('明天早上');
    expect(roughMinutes([100, 200])).toBeNull();
    expect(errorRatios([{ estimated: 100, actual: 90 }, { estimated: 100, actual: 120 }])).toBeNull();
    const ratios = errorRatios([0.8, 0.9, 1, 1.2, 1.4].map((k) => ({ estimated: 100, actual: 100 * k })))!;
    expect(ratios.low).toBeCloseTo(0.88);
    expect(ratios.high).toBeCloseTo(1.24);
    // always around the drying time, even when every estimate was too short
    expect(errorRatios([1.1, 1.2, 1.3].map((k) => ({ estimated: 100, actual: 100 * k })))!.low).toBe(1);
    expect(etaRange(T('2026-12-11T18:00:00'), T('2026-12-11T14:00:00'), { low: 0.75, high: 1.5 }))
      .toEqual({ low: T('2026-12-11T17:00:00'), high: T('2026-12-11T20:00:00') });
    expect(etaRange(T('2026-12-11T13:00:00'), T('2026-12-11T14:00:00'), { low: 0.75, high: 1.5 })).toBeNull();
    expect(roughMinutes([100, 200, 300, 400, 500])).toEqual({ low: 180, mid: 300, high: 420 });
  });
});
