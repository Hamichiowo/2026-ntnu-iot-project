// Runs the dryness detection (dryDetection.ts, docs/DRY-DETECTION.md) on every stored clip reading:
//   - no session on the clip: a confirmed wet hang starts one, back-dated to the hang, with no garment
//     (未指定衣物) and a notice asking which garment it is;
//   - no session yet, but a hang whose 40 minutes have not passed: clips.pending_hang_at (確認中),
//     cleared once the hang is confirmed either way or a session is drying;
//   - a session drying: records stage 1 / stage 2 the first time they hold (with a notice each) and
//     ends it when the clothes are taken down or the next wet clothes are hung ('dry' once stage 1
//     was reached, else 'early').
// Nothing is kept in memory: each check reads the session's readings again and recomputes, so a
// restart neither misses nor repeats anything (stages and notices already written are kept). Checks
// of one clip run one at a time; a reading arriving meanwhile asks for one more check afterwards.
// Only real clips with a weight calibration (clip_scales) are checked. A failed check writes nothing
// and is logged; the next reading tries again.
import { globalEventBus, type EventBus } from '../../lib/event-bus';
import { requireSql, type Sql } from '../../db/client';
import { clipDividers, clipScales, withDrying } from '../../db/repositories/clips.repo';
import { minuteReadings } from '../../db/repositories/clothes-raw.repo';
import { insertNotice, type NoticeKind } from '../../db/repositories/notices.repo';
import * as sessions from '../../db/repositories/sessions.repo';
import {
  HX711_FAIL_BELOW, SWAP_GRACE_MIN, countToOhmUnclipped, evaluateActive, findAutoStart, findPendingHang, minuteBuckets, type RawReading,
} from './dryDetection';
import { dividerAt, type Divider } from './resistance';
import { countToGram, scaleAt, type Scale } from './weight';

const MIN = 60_000, HOUR = 3_600_000;
// Readings before the start that are read too, to find the hang (START_MATCH_MIN plus the 5 rows before it).
export const LOOK_BEFORE_MS = 30 * MIN;
// How far back an idle clip looks for a hang (a hang is confirmed 40 minutes later).
export const IDLE_LOOKBACK_MS = 3 * HOUR;
// Sessions running longer than this are not judged any more (nothing dries for three days).
export const MAX_SESSION_MS = 72 * HOUR;

export interface ClipInfo { is_demo: boolean; auto_last_event_at: Date | null; pending_hang_at: Date | null; scales: Scale[]; dividers: Divider[] }

// What one check may read and write, all inside one transaction.
export interface DryTx {
  activeSession(): Promise<{ id: string; started_at: Date; stage1_at: Date | null; stage2_at: Date | null } | null>;
  lastEnd(): Promise<Date | null>;
  minuteReadings(from: Date, to: Date): Promise<RawReading[]>;
  setStages(id: string, stage1At: Date | null, stage2At: Date | null): Promise<void>;
  endSession(id: string, endedAt: Date, outcome: 'dry' | 'early', actualMin: number | null): Promise<void>;
  startSession(startedAt: Date): Promise<string>;
  setAutoEvent(at: Date): Promise<void>;
  setPendingHang(at: Date | null): Promise<void>;
  notice(sessionId: string, kind: NoticeKind): Promise<boolean>;
}

export interface DryStore {
  clip(clipId: string): Promise<ClipInfo | null>;
  transaction<T>(clipId: string, work: (tx: DryTx) => Promise<T>): Promise<T>;
}

// clip: the clip's pending hang (確認中) changed.
export interface CheckResult { created: string[]; updated: string[]; notices: number; clip: boolean }

// One check of one clip at `now`.
export async function checkClip(store: DryStore, clipId: string, now: Date): Promise<CheckResult> {
  const result: CheckResult = { created: [], updated: [], notices: 0, clip: false };
  const clip = await store.clip(clipId);
  if (!clip || clip.is_demo || !clip.scales.length) return result;
  const toGram = (count: number, time: number) => {
    const scale = scaleAt(clip.scales, time);
    return scale ? countToGram(count, scale) : null;
  };
  const toOhm = (count: number, time: number) => {
    const divider = dividerAt(clip.dividers, time);
    return divider ? countToOhmUnclipped(count, divider) : NaN;
  };

  await store.transaction(clipId, async (tx) => {
    const notify = async (sessionId: string, kind: NoticeKind) => { if (await tx.notice(sessionId, kind)) result.notices++; };
    const startAt = async (time: number) => {
      const id = await tx.startSession(new Date(time));
      await tx.setAutoEvent(new Date(time));
      await notify(id, 'auto_start');
      result.created.push(id);
    };

    const pendingNow = clip.pending_hang_at ? new Date(clip.pending_hang_at).getTime() : null;
    const setPending = async (time: number | null) => {
      if (time === pendingNow) return;
      await tx.setPendingHang(time === null ? null : new Date(time));
      result.clip = true;
    };

    const active = await tx.activeSession();
    if (!active) {
      const lastEnd = await tx.lastEnd();
      // Never a hang before the last record ended, nor the hang already acted on or the steps right
      // after it (a session someone deleted stays deleted).
      const acted = clip.auto_last_event_at ? new Date(clip.auto_last_event_at).getTime() + SWAP_GRACE_MIN * MIN : 0;
      const notBefore = Math.max(lastEnd ? new Date(lastEnd).getTime() : 0, acted);
      const rows = await tx.minuteReadings(new Date(now.getTime() - IDLE_LOOKBACK_MS), now);
      const buckets = minuteBuckets(rows, toGram, toOhm);
      const hang = findAutoStart(buckets, notBefore);
      if (hang) await startAt(hang.time);
      await setPending(hang ? null : findPendingHang(buckets, notBefore)?.time ?? null);
      return;
    }
    await setPending(null);

    const started = new Date(active.started_at).getTime();
    if (now.getTime() - started > MAX_SESSION_MS) return;
    const rows = await tx.minuteReadings(new Date(started - LOOK_BEFORE_MS), now);
    const ms = (d: Date | null) => (d ? new Date(d).getTime() : null);
    const v = evaluateActive(minuteBuckets(rows, toGram, toOhm), {
      started_at: started, stage1_at: ms(active.stage1_at), stage2_at: ms(active.stage2_at),
    });
    const newStage1 = active.stage1_at === null && v.stage1_at !== null;
    const newStage2 = active.stage2_at === null && v.stage2_at !== null;
    if (newStage1 || newStage2) {
      await tx.setStages(active.id, v.stage1_at === null ? null : new Date(v.stage1_at), v.stage2_at === null ? null : new Date(v.stage2_at));
      if (newStage1) await notify(active.id, 'stage1');
      if (newStage2) await notify(active.id, 'stage2');
      result.updated.push(active.id);
    }
    if (v.end) {
      const endedAt = Math.max(v.end.time, started);
      const dry = v.stage1_at !== null && v.stage1_at <= endedAt;
      await tx.endSession(active.id, new Date(endedAt), dry ? 'dry' : 'early', dry ? Math.round((endedAt - started) / MIN) : null);
      await notify(active.id, 'auto_end');
      if (!result.updated.includes(active.id)) result.updated.push(active.id);
      // The next wet clothes were hung: they dry from the same minute on.
      if (v.end.kind === 'wet') await startAt(endedAt);
    }
  });
  return result;
}

// ===== The store on PostgreSQL =====
export const pgStore: DryStore = {
  async clip(clipId) {
    const rows = await requireSql('detection')`SELECT is_demo, auto_last_event_at, pending_hang_at FROM clips WHERE id = ${clipId}::uuid`;
    if (!rows.length) return null;
    const [scales, dividers] = await Promise.all([clipScales(clipId), clipDividers(clipId)]);
    return { is_demo: rows[0].is_demo, auto_last_event_at: rows[0].auto_last_event_at, pending_hang_at: rows[0].pending_hang_at, scales, dividers };
  },
  transaction(clipId, work) {
    return withDrying((sql: Sql) => work({
      activeSession: () => sessions.lockActiveSessionOfClip(sql, clipId),
      lastEnd: () => sessions.lastEndOfClip(sql, clipId),
      minuteReadings: (from, to) => minuteReadings(sql, clipId, from, to, HX711_FAIL_BELOW),
      setStages: (id, s1, s2) => sessions.setSessionStages(sql, id, s1, s2),
      endSession: (id, endedAt, outcome, actual) => sessions.endSessionRow(sql, id, endedAt, outcome, actual),
      startSession: (startedAt) => sessions.insertSession(sql, {
        clip_id: clipId, garment_id: null, started_at: startedAt, predicted_min: null, is_demo: false, demo_seed: null,
      }),
      setAutoEvent: async (at) => { await sql`UPDATE clips SET auto_last_event_at = ${at} WHERE id = ${clipId}::uuid`; },
      setPendingHang: async (at) => { await sql`UPDATE clips SET pending_hang_at = ${at} WHERE id = ${clipId}::uuid`; },
      notice: (sessionId, kind) => insertNotice(sql, sessionId, clipId, kind),
    }));
  },
};

// Subscribes to stored readings. Returns the function that stops it.
export function createDryWatch(store: DryStore = pgStore, bus: EventBus = globalEventBus, clock = () => new Date()) {
  const state = new Map<string, { running: boolean; again: boolean }>();
  async function run(clipId: string) {
    const s = state.get(clipId)!;
    do {
      s.again = false;
      try {
        const r = await checkClip(store, clipId, clock());
        const at = new Date().toISOString();
        for (const id of r.created) bus.emit('drying_changed', { entity: 'session', action: 'create', id, timestamp: at });
        for (const id of r.updated) bus.emit('drying_changed', { entity: 'session', action: 'update', id, timestamp: at });
        if (r.clip) bus.emit('drying_changed', { entity: 'clip', action: 'update', id: clipId, timestamp: at });
        if (r.notices) bus.emit('drying_changed', { entity: 'notice', action: 'create', id: null, timestamp: at });
      } catch (error) {
        // No database or tables yet, or a write raced a manual change: the next reading tries again.
        if (!/unavailable/i.test((error as Error).message)) console.error(`[DryWatch] clip ${clipId}:`, error);
      }
    } while (s.again);
    s.running = false;
  }
  const request = (clipId: string) => {
    const s = state.get(clipId) ?? { running: false, again: false };
    state.set(clipId, s);
    if (s.running) { s.again = true; return Promise.resolve(); }
    s.running = true;
    return run(clipId);
  };
  const off = bus.on('clothes_raw', (event) => { void request(event.clip_id); });
  return { request, stop: off };
}

export function startDryWatch(): () => void {
  return createDryWatch().stop;
}
