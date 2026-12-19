import { submitTrainingPhoto, type TrainingPhotoDraft } from './useTrainingCandidates';
// Clips, garments, drying sessions and records from the server — real and demo alike.
// Demo rows are stored on the server with is_demo = true; they are only requested
// (?demo=include) while the demo data setting is on, and every row keeps its `demo` flag
// so pages can label it. Writes go to the server; the page changes only after they succeed.
//
// Module-level store: pages call useDrying() from setup. Nothing is polled:
//   - everything is loaded when the first page opens (and when the demo switch changes);
//   - after a write, only what that write can change is reloaded (see `write`);
//   - other tabs' writes arrive as /ws `drying_changed` and reload the same way;
//   - each clip's newest reading and online state follow /ws `clothes_raw`;
//   - the active sessions' `live` (the predictor's prediction) is reloaded on /ws `prediction_changed`;
//   - after the socket reconnects, everything is reloaded.
// Records (ended sessions): the newest RECENT_LIMIT are always loaded (overview, demo curves);
// pages that list or average the whole history ask for it with useDrying({ fullHistory: true }).
import type { Divider } from '../utils/resistance';
import type { Scale } from '../utils/weight';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { Material, StyleKey } from '../constants/garments';
import type { Field } from './useClothesData';
import { useSettings } from './useSettings';
import { clothesLiveState } from './useClothesData';
import { dryingApi as api, type DryWeightBody } from '../api/drying.api';
import { onReconnect, subscribe, type ClothesRawMessage, type DryingChangedMessage, type PredictionChangedMessage } from '../realtime/wsClient';

export interface Garment {
  id: string; name: string; style: StyleKey; color: string; material: Material;
  demo: boolean; dryCount: number; sessionCount: number; busy: boolean;
  // Live prediction inputs (composables/usePrediction.ts): the dry weight WITH the clip in grams
  // ('clip' read on a clip, 'manual' typed in + clip weight), and how many records the predictor
  // could use as this garment's history.
  dryWeightG: number | null; dryWeightSource: 'clip' | 'manual' | null; dryWeightAt: number | null; validRecords: number;
}
export type GarmentDraft = Pick<Garment, 'name' | 'style' | 'color' | 'material'> & { trainingPhoto?: TrainingPhotoDraft };
// seed: demo sessions only, the seed of their simulated sensor curves (utils/demoSensor.ts).
// live: the prediction shown now (the predictor's, or the starting estimate with source 'baseline';
// etaAt null: no estimate, the session has no garment yet).
// garmentId null: the clip started the session itself and nobody picked the garment yet (未指定衣物);
// then there is no starting estimate either (totalMin / predictedMin null).
// stage1At / stage2At: when the automatic dryness detection saw "almost dry" / "dry through".
export interface Live { source: string; scenario: string | null; etaAt: number | null; progress: number | null; updatedAt: number | null }
export interface Session {
  id: string; clipId: string; garmentId: string | null; startedAt: number; totalMin: number | null; demo: boolean; seed: number | null;
  live: Live | null; stage1At: number | null; stage2At: number | null;
}
export interface DryRecord {
  id: string; clipId: string; garmentId: string | null; startedAt: number; endedAt: number;
  actualMin: number | null; predictedMin: number | null; outcome: 'dry' | 'early'; demo: boolean; seed: number | null;
  stage1At: number | null; stage2At: number | null;
}
// One session from GET /sessions/:id: drying (endedAt null) or ended.
export interface SessionDetail {
  id: string; clipId: string; garmentId: string | null; startedAt: number; endedAt: number | null; predictedMin: number | null;
  actualMin: number | null; outcome: 'dry' | 'early' | null; demo: boolean; seed: number | null;
  garment: { id: string; name: string; style: StyleKey; color: string; material: Material } | null;
  stage1At: number | null; stage2At: number | null;
}
export interface RecordPatch { garment_id?: string; started_at?: string; ended_at?: string }
export interface ClipReading { timestamp: string; hx711_raw: number | null; ads1115_raw: number | null; touch_raw: number | null }
// deviceId: the ESP32's id once the clip has reported; online/latest come from the server per clip.
export interface Clip {
  id: string; name: string; topic: string | null; demo: boolean; predictMethod: Field; airboxId: string | null;
  deviceId: string | null; online: boolean; latest: ClipReading | null;
  dividers: Divider[];  // divider resistor settings for showing the resistance in ohms (oldest first)
  scales: Scale[];      // HX711 calibrations for showing the weight in grams (oldest first)
  clipWeightG: number | null;  // the clip's own weight, added to a dry weight typed in by hand
  pendingHangAt: number | null;  // a hang seen but not confirmed wet or dry yet (its first 40 minutes): 確認中
}

const MIN = 60000;
const RECENT_LIMIT = 100;
const FULL_LIMIT = 1000;

const clips = ref<Clip[]>([]);
const garments = ref<Garment[]>([]);
const sessions = ref<Session[]>([]);
const records = ref<DryRecord[]>([]);
const loaded = ref(false);
const loadError = ref('');

const { settings } = useSettings();
const includeDemo = () => settings.demo_data;

const ms = (value: string | null) => (value ? new Date(value).getTime() : 0);
const msOrNull = (value: string | null | undefined) => (value ? new Date(value).getTime() : null);

/* eslint-disable @typescript-eslint/no-explicit-any */
const toClip = (c: any): Clip => ({
  id: c.id, name: c.name, topic: c.topic, demo: c.is_demo, predictMethod: c.predict_method, airboxId: c.airbox_id,
  deviceId: c.device_id ?? null, online: !!c.online, latest: c.latest ?? null, dividers: c.dividers ?? [], scales: c.scales ?? [],
  clipWeightG: c.clip_weight_g ?? null, pendingHangAt: c.pending_hang_at ? Date.parse(c.pending_hang_at) : null,
});
const toGarment = (g: any): Garment => ({
  id: g.id, name: g.name, style: g.style, color: g.color, material: g.material, demo: g.is_demo, dryCount: g.dry_count ?? 0,
  sessionCount: g.session_count ?? 0, busy: !!g.busy,
  dryWeightG: g.dry_weight_g ?? null, dryWeightSource: g.dry_weight_source ?? null, dryWeightAt: g.dry_weight_at ? ms(g.dry_weight_at) : null,
  validRecords: g.valid_records ?? 0,
});
const toLive = (l: any): Live | null => (l ? {
  source: l.source, scenario: l.scenario ?? null, etaAt: msOrNull(l.eta_at), progress: l.progress ?? null, updatedAt: l.updated_at ? ms(l.updated_at) : null,
} : null);
const toSession = (s: any): Session => ({
  id: s.id, clipId: s.clip_id, garmentId: s.garment_id ?? null, startedAt: ms(s.started_at), totalMin: s.predicted_min ?? null, demo: s.is_demo,
  seed: s.demo_seed ?? null, live: toLive(s.live), stage1At: msOrNull(s.stage1_at), stage2At: msOrNull(s.stage2_at),
});
const toRecord = (s: any): DryRecord => ({
  id: s.id, clipId: s.clip_id, garmentId: s.garment_id ?? null, startedAt: ms(s.started_at), endedAt: ms(s.ended_at),
  actualMin: s.actual_min, predictedMin: s.predicted_min ?? null, outcome: s.outcome, demo: s.is_demo, seed: s.demo_seed ?? null,
  stage1At: msOrNull(s.stage1_at), stage2At: msOrNull(s.stage2_at),
});
const toDetail = (s: any): SessionDetail => ({
  id: s.id, clipId: s.clip_id, garmentId: s.garment_id ?? null, startedAt: ms(s.started_at), endedAt: s.ended_at ? ms(s.ended_at) : null,
  predictedMin: s.predicted_min ?? null, actualMin: s.actual_min, outcome: s.outcome, demo: s.is_demo, seed: s.demo_seed ?? null,
  garment: s.garment ?? null, stage1At: msOrNull(s.stage1_at), stage2At: msOrNull(s.stage2_at),
});
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------- loading
type Part = 'clips' | 'garments' | 'sessions' | 'records';
const ALL: Part[] = ['clips', 'garments', 'sessions', 'records'];
let fullHistoryUsers = 0;
const recordLimit = () => (fullHistoryUsers ? FULL_LIMIT : RECENT_LIMIT);

// Each part keeps only the answer of its newest request (a slow old answer never overwrites a newer one).
const requestIds: Record<Part, number> = { clips: 0, garments: 0, sessions: 0, records: 0 };
const loaders: Record<Part, () => Promise<() => void>> = {
  clips: async () => { const d = await api.clips(includeDemo()); return () => { clips.value = d.clips.map(toClip); }; },
  garments: async () => { const d = await api.garments(includeDemo()); return () => { garments.value = d.garments.map(toGarment); }; },
  sessions: async () => { const d = await api.activeSessions(includeDemo()); return () => { sessions.value = d.sessions.map(toSession); }; },
  records: async () => { const d = await api.records(includeDemo(), recordLimit()); return () => { records.value = d.records.map(toRecord); }; },
};

// Reloads the given parts together, so the page never shows them out of step with each other.
async function load(parts: Part[]) {
  const ids = parts.map((part) => ++requestIds[part]);
  try {
    const apply = await Promise.all(parts.map((part) => loaders[part]()));
    parts.forEach((part, i) => { if (ids[i] === requestIds[part]) apply[i](); });
    if (parts.length === ALL.length) loaded.value = true;
    loadError.value = '';
  } catch (err) {
    if (parts.every((part, i) => ids[i] === requestIds[part])) loadError.value = `無法讀取衣物與晾衣紀錄：${(err as Error).message}`;
  }
}

export const refreshDrying = () => load(ALL);
// The demo switch changes what the server sends.
watch(() => settings.demo_data, () => { void refreshDrying(); });

// ---------------------------------------------------------------- writes
// While a write (and the reload after it) is under way, drying_changed messages are not acted on:
// the reload that follows the write already covers its own change and anything committed before it.
let writing = 0;
async function write<T>(send: () => Promise<T>, reload: Part[]): Promise<T> {
  writing++;
  try {
    const data = await send();
    await load(reload);
    return data;
  } finally { writing--; }
}

export const dryingApi = {
  async addGarment(draft: GarmentDraft, demo: boolean) {
    const { trainingPhoto, ...fields } = draft;
    const data = await write(() => api.addGarment({ ...fields, is_demo: demo }), ['garments']);
    const garment = toGarment(data.garment);
    await submitTrainingPhoto(trainingPhoto, garment.id);
    return garment;
  },
  // The garment's name, style and material show on its sessions and records too.
  async updateGarment(id: string, patch: Partial<GarmentDraft>) {
    const { trainingPhoto, ...fields } = patch;
    const result = await write(() => api.patchGarment(id, fields), ['garments']);
    await submitTrainingPhoto(trainingPhoto, id);
    return result;
  },
  deleteGarment: (id: string) => write(() => api.deleteGarment(id), ['garments']),
  async getSession(id: string) {
    const data = await api.session(id);
    return toDetail(data.session);
  },
  async updateRecord(id: string, patch: RecordPatch) {
    const data = await write(() => api.patchRecord(id, patch), ['records', 'garments']);
    return toDetail(data.session);
  },
  deleteRecord: (id: string) => write(() => api.deleteRecord(id), ['records', 'garments']),
  // garment null = 未指定衣物 (real clips only). demo (demo clips only): curve seed, and how many minutes ago the garment was hung up.
  async startSession(clipId: string, garment: { id: string } | GarmentDraft | null, demo?: { seed: number; elapsed_min: number }) {
    const trainingPhoto = !garment || 'id' in garment ? undefined : garment.trainingPhoto;
    const body = { clip_id: clipId, ...(!garment ? {} : 'id' in garment ? { garment_id: garment.id } : { garment: (({ trainingPhoto: _photo, ...fields }) => fields)(garment) }), ...(demo ? { demo } : {}) };
    // A garment given inline is created with the session; garments also carry `busy`.
    const data = await write(() => api.startSession(body), ['sessions', 'garments']);
    const session = toSession(data.session);
    if (session.garmentId) await submitTrainingPhoto(trainingPhoto, session.garmentId);
    return session;
  },
  swapGarment: (sessionId: string, garmentId: string) => write(() => api.swapGarment(sessionId, garmentId), ['sessions', 'garments']),
  endSession: (sessionId: string, outcome: 'dry' | 'early' | 'cancel') =>
    write(() => api.endSession(sessionId, outcome), outcome === 'cancel' ? ['sessions', 'garments'] : ['sessions', 'garments', 'records']),
  setClipMethod: (clipId: string, method: Field) => write(() => api.patchClip(clipId, { predict_method: method }), ['clips']),
  setClipWeight: (clipId: string, grams: number | null) => write(() => api.patchClip(clipId, { clip_weight_g: grams }), ['clips']),
  // 'clip': read the clip's weight now (the dry garment hanging on it); 'manual': grams of the garment alone.
  setDryWeight: (garmentId: string, body: DryWeightBody) => write(() => api.setDryWeight(garmentId, body), ['garments']),
  clearDryWeight: (garmentId: string) => write(() => api.clearDryWeight(garmentId), ['garments']),
  // A demo clip goes with its demo sessions and records.
  removeClip: (clipId: string) => write(() => api.deleteClip(clipId), ALL),
  addDivider: (clipId: string, divider: { since: string; divider_ohm: number; open_count: number }) =>
    write(() => api.addDivider(clipId, divider), ['clips']),
  deleteDivider: (clipId: string, dividerId: string) => write(() => api.deleteDivider(clipId, dividerId), ['clips']),
  addScale: (clipId: string, scale: { since: string; tare_count: number; counts_per_gram: number }) =>
    write(() => api.addScale(clipId, scale), ['clips']),
  deleteScale: (clipId: string, scaleId: string) => write(() => api.deleteScale(clipId, scaleId), ['clips']),
  resetDemo: () => write(() => api.resetDemo(), ALL),
};

// ---------------------------------------------------------------- realtime
// Another tab (or a clip registering) changed something: reload what that kind of change touches.
// Notices (useNotices.ts) change nothing here.
const CHANGED: Record<DryingChangedMessage['entity'], Part[]> = {
  clip: ['clips'], garment: ['garments'], session: ['sessions', 'garments', 'records'], demo: ALL, notice: [],
};
let pendingParts = new Set<Part>();
let changeTimer: ReturnType<typeof setTimeout> | undefined;
function onDryingChanged(message: DryingChangedMessage) {
  if (writing) return;
  const parts = message.entity === 'clip' && message.action === 'delete' ? ALL : CHANGED[message.entity] ?? ALL;
  if (!parts.length) return;
  parts.forEach((part) => pendingParts.add(part));
  // Several messages in a row (e.g. a demo reset) become one reload.
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => { const next = [...pendingParts]; pendingParts = new Set(); void load(next); }, 150);
}

// The predictor wrote a new prediction (or one went stale, or the switch changed): the active
// sessions carry `live`, so reload only those.
function onPredictionChanged(message: PredictionChangedMessage) {
  if (!message.sessions || writing) return;
  pendingParts.add('sessions');
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => { const next = [...pendingParts]; pendingParts = new Set(); void load(next); }, 150);
}

// A clip's newest reading; it is online while its readings are fresh (the server's stale_after_ms).
function onClothesRaw(message: ClothesRawMessage) {
  const clip = clips.value.find((c) => c.id === message.clip_id);
  if (!clip) return;
  if (clip.latest && Date.parse(clip.latest.timestamp) >= Date.parse(message.timestamp)) return;
  clip.latest = { timestamp: message.timestamp, hx711_raw: message.hx711_raw, ads1115_raw: message.ads1115_raw, touch_raw: message.touch_raw };
  clip.online = true;
}
function expireOnline() {
  const now = Date.now();
  for (const clip of clips.value) {
    if (clip.online && !clip.demo && clip.latest && now - Date.parse(clip.latest.timestamp) > clothesLiveState.staleAfterMs.value) clip.online = false;
  }
}

// ---------------------------------------------------------------- page registration (ref-counted)
let users = 0;
let stop: Array<() => void> = [];
let onlineTimer: ReturnType<typeof setInterval> | undefined;

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((item) => [item.id, item]));
const garmentMap = computed(() => byId(garments.value));

// fullHistory: the page needs every record (up to FULL_LIMIT), not just the recent ones.
export function useDrying(options: { fullHistory?: boolean } = {}) {
  onMounted(() => {
    users++;
    if (options.fullHistory) fullHistoryUsers++;
    if (users === 1) {
      stop = [subscribe('drying_changed', onDryingChanged), subscribe('prediction_changed', onPredictionChanged), subscribe('clothes_raw', onClothesRaw), onReconnect(() => { void refreshDrying(); })];
      onlineTimer = setInterval(expireOnline, 15000);
      void refreshDrying();
    } else if (options.fullHistory && fullHistoryUsers === 1 && records.value.length >= RECENT_LIMIT) {
      void load(['records']);  // there may be more than the recent ones already loaded
    }
  });
  onUnmounted(() => {
    users--;
    if (options.fullHistory) fullHistoryUsers--;
    if (!users) {
      stop.forEach((off) => off()); stop = [];
      clearInterval(onlineTimer);
    }
  });
  return { clips, garments, sessions, records, loaded, loadError, garmentMap, refreshDrying, ...dryingApi };
}

// Read-only access without registering a page (for composables).
export const dryingState = { clips, garments, sessions, records, loaded, loadError, garmentMap };
// null: no starting estimate (the session has no garment yet).
export const dryAtOf = (session: Session) => (session.totalMin === null ? null : session.startedAt + session.totalMin * MIN);
