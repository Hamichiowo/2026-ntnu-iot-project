// The watcher replayed over recorded days with an in-memory store (no database): what it creates,
// records, ends and announces.
import { describe, expect, it } from 'bun:test';
import { EventBus } from '../src/lib/event-bus';
import type { RawReading } from '../src/services/clothes/dryDetection';
import { checkClip, createDryWatch, type ClipInfo, type DryStore } from '../src/services/clothes/dryWatch';
import { CPG, NEW_DIVIDER, OLD_DIVIDER, TARE, readings, taipei } from './recorded';

type Row = { id: string; started_at: Date; ended_at: Date | null; outcome: 'dry' | 'early' | null; actual_min: number | null; stage1_at: Date | null; stage2_at: Date | null };

function memoryStore(rows: RawReading[], clip: Partial<ClipInfo> = {}) {
  const info: ClipInfo = {
    is_demo: false, auto_last_event_at: null, pending_hang_at: null, dividers: [OLD_DIVIDER, NEW_DIVIDER],
    scales: [{ since: '2026-01-01T00:00:00Z', tare_count: TARE, counts_per_gram: CPG }], ...clip,
  };
  const sessions: Row[] = [];
  const notices: { session: string; kind: string }[] = [];
  const pendingLog: (Date | null)[] = [];
  let next = 1;
  const store: DryStore = {
    clip: async () => info,
    transaction: async (_clip, work) => work({
      activeSession: async () => sessions.find((s) => !s.ended_at) ?? null,
      lastEnd: async () => sessions.reduce<Date | null>((m, s) => (s.ended_at && (!m || s.ended_at > m) ? s.ended_at : m), null),
      minuteReadings: async (from, to) => rows.filter((r) => r.time >= from.getTime() && r.time <= to.getTime()),
      setStages: async (id, s1, s2) => {
        const s = sessions.find((x) => x.id === id)!;
        s.stage1_at ??= s1; s.stage2_at ??= s2;
      },
      endSession: async (id, endedAt, outcome, actual) => { Object.assign(sessions.find((x) => x.id === id)!, { ended_at: endedAt, outcome, actual_min: actual }); },
      startSession: async (startedAt) => {
        const id = `s${next++}`;
        sessions.push({ id, started_at: startedAt, ended_at: null, outcome: null, actual_min: null, stage1_at: null, stage2_at: null });
        return id;
      },
      setAutoEvent: async (at) => { info.auto_last_event_at = at; },
      setPendingHang: async (at) => { info.pending_hang_at = at; pendingLog.push(at); },
      notice: async (session, kind) => {
        if (notices.some((n) => n.session === session && n.kind === kind)) return false;
        notices.push({ session, kind });
        return true;
      },
    }),
  };
  return { store, sessions, notices, info, pendingLog };
}

// Checks every `step` minutes from `from` to `to`, with only the readings up to each check visible.
async function replay(file: string, from: string, to: string, step = 10, clip: Partial<ClipInfo> = {}, before: Row[] = []) {
  const all = readings(file);
  const visible: RawReading[] = [];
  const mem = memoryStore(visible, clip);
  mem.sessions.push(...before);
  let i = 0;
  for (let now = taipei(from); now <= taipei(to); now += step * 60_000) {
    while (i < all.length && all[i].time <= now) visible.push(all[i++]);
    await checkClip(mem.store, 'clip', new Date(now));
  }
  return mem;
}

describe('Dry watch over a recorded day', () => {
  it('S1: starts at the hang, reaches both stages, ends as dry when the rag is taken down', async () => {
    const { sessions, notices, info } = await replay('clothes_rag_drying_20261114.csv', '2026-11-14 01:20', '2026-11-14 16:10');
    expect(sessions).toHaveLength(1);
    const [s] = sessions;
    expect(s.started_at).toEqual(new Date(taipei('2026-11-14 01:21')));
    expect(info.auto_last_event_at).toEqual(s.started_at);
    expect(s.stage1_at).not.toBeNull();
    expect(s.stage2_at!.getTime()).toBeGreaterThanOrEqual(s.stage1_at!.getTime());
    expect(s.ended_at).toEqual(new Date(taipei('2026-11-14 15:23')));
    expect(s.outcome).toBe('dry');
    expect(s.actual_min).toBe(842);
    expect(notices.map((n) => n.kind)).toEqual(['auto_start', 'stage1', 'stage2', 'auto_end']);
  }, 60_000);

  it('S3: a session running when the next wet rag is hung ends early and a new one starts', async () => {
    const before = [{ id: 'old', started_at: new Date(taipei('2026-11-16 23:00')), ended_at: null, outcome: null, actual_min: null, stage1_at: null, stage2_at: null }];
    const { sessions, notices } = await replay('clothes_raw_20261117-0119_20261117-2030.csv', '2026-11-17 01:20', '2026-11-17 02:30', 10, {}, before);
    expect(sessions.map((s) => [s.id, s.ended_at, s.outcome])).toEqual([
      ['old', new Date(taipei('2026-11-17 01:28')), 'early'],
      ['s1', null, null],
    ]);
    expect(sessions[1].started_at).toEqual(new Date(taipei('2026-11-17 01:28')));
    expect(notices).toEqual([{ session: 'old', kind: 'auto_end' }, { session: 's1', kind: 'auto_start' }]);
  });

  it('does not start again from a hang it already acted on, or one before the last record ended', async () => {
    const hang = new Date(taipei('2026-11-14 01:21'));
    // 01:39 is the rag still settling (a second step 18 minutes later), not a new hang.
    expect((await replay('clothes_rag_drying_20261114.csv', '2026-11-14 02:10', '2026-11-14 02:30', 10, { auto_last_event_at: hang })).sessions).toEqual([]);
    const ended = [{ id: 'r', started_at: new Date(taipei('2026-11-14 01:00')), ended_at: new Date(taipei('2026-11-14 02:00')), outcome: 'early' as const, actual_min: null, stage1_at: null, stage2_at: null }];
    expect((await replay('clothes_rag_drying_20261114.csv', '2026-11-14 02:10', '2026-11-14 02:30', 10, {}, ended)).sessions).toHaveLength(1);
  });

  it('shows the hang as pending (確認中) until it is confirmed, then clears it', async () => {
    const early = await replay('clothes_rag_drying_20261114.csv', '2026-11-14 01:20', '2026-11-14 01:50', 5);
    expect(early.sessions).toEqual([]);
    expect(early.info.pending_hang_at).toEqual(new Date(taipei('2026-11-14 01:21')));
    const later = await replay('clothes_rag_drying_20261114.csv', '2026-11-14 01:20', '2026-11-14 02:30', 5);
    expect(later.sessions).toHaveLength(1);
    expect(later.info.pending_hang_at).toBeNull();
    expect(later.pendingLog).toEqual([new Date(taipei('2026-11-14 01:21')), null]);
  });

  it('leaves demo clips and clips without a weight calibration alone', async () => {
    expect((await replay('clothes_rag_drying_20261114.csv', '2026-11-14 02:10', '2026-11-14 02:20', 10, { is_demo: true })).sessions).toEqual([]);
    expect((await replay('clothes_rag_drying_20261114.csv', '2026-11-14 02:10', '2026-11-14 02:20', 10, { scales: [] })).sessions).toEqual([]);
    expect((await replay('clothes_rag_drying_20261114.csv', '2026-11-14 02:10', '2026-11-14 02:20', 10,
      { scales: [{ since: '2026-12-01T00:00:00Z', tare_count: TARE, counts_per_gram: CPG }] })).sessions).toEqual([]);
  });
});

describe('Dry watch on the event bus', () => {
  it('checks a clip on each stored reading, one check at a time, and announces what changed', async () => {
    const all = readings('clothes_rag_drying_20261114.csv').filter((r) => r.time <= taipei('2026-11-14 02:05'));
    const mem = memoryStore(all);
    let checks = 0;
    const store: DryStore = { ...mem.store, clip: async (id) => { checks++; return mem.store.clip(id); } };
    const bus = new EventBus();
    const seen: string[] = [];
    bus.on('drying_changed', (e) => { seen.push(`${e.entity}:${e.action}`); });
    const watch = createDryWatch(store, bus, () => new Date(taipei('2026-11-14 02:05')));
    const raw = { clip_id: 'clip', id: '1', timestamp: '', hx711_raw: null, ads1115_raw: null, touch_raw: null };
    bus.emit('clothes_raw', raw);
    bus.emit('clothes_raw', raw);   // arrives while the first check runs → one more check afterwards
    bus.emit('clothes_raw', raw);
    await watch.request('clip');
    while (checks < 2) await Bun.sleep(5);
    await Bun.sleep(20);
    watch.stop();
    expect(checks).toBe(2);
    expect(seen).toEqual(['session:create', 'notice:create']);
    expect(mem.sessions).toHaveLength(1);
  });
});
