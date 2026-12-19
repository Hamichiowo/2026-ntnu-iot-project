import { describe, expect, it } from 'bun:test';
import { mount } from './helpers';
import { clothesApi } from '../src/routes';
import { HttpError } from '../src/lib/errors';
import { checkRecordTimes, parseGarment, parseOutcome, parseRecordPatch, parseStart } from '../src/services/clothes/drying.validation';
import { BASE_MINUTES, predictMinutes, swappedPrediction } from '../src/services/clothes/prediction';
import { isUuid } from '../src/lib/validation';

const garment = { name: '白色班服', style: 'tee', color: '#F2F1EC', material: '棉' };
const CLIP = '11111111-1111-4111-8111-111111111111';
const GARMENT = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const status = (fn: () => unknown) => { try { fn(); return 0; } catch (error) { return error instanceof HttpError ? error.status : -1; } };

describe('Drying prediction', () => {
  it('uses the garment average, or the material default without history', () => {
    expect(predictMinutes('棉', [])).toBe(BASE_MINUTES['棉']);
    expect(predictMinutes('牛仔布', [400, 451])).toBe(426);
    expect(predictMinutes('棉', [0])).toBe(1);
  });
  it('never predicts a swapped garment to be dry before now', () => {
    expect(swappedPrediction(200, 110)).toBe(210);
    expect(swappedPrediction(30, 285)).toBe(285);
  });
});

describe('Ids', () => {
  it('accepts only UUIDs', () => {
    expect(isUuid(CLIP)).toBe(true);
    expect(isUuid(CLIP.toUpperCase())).toBe(true);
    for (const value of ['c1', 'g_fc0a0cd79e04', 'demo-s1', `${CLIP}x`, '', null, 1]) expect(isUuid(value)).toBe(false);
  });
});

describe('Drying body validation', () => {
  it('requires every garment field on create and at least one on update', () => {
    expect(parseGarment({ ...garment, name: '  白色班服 ' })).toEqual(garment);
    expect(status(() => parseGarment({ ...garment, style: undefined }))).toBe(400);
    expect(status(() => parseGarment({ ...garment, color: 'red' }))).toBe(400);
    expect(status(() => parseGarment({ ...garment, material: '絲' }))).toBe(400);
    expect(status(() => parseGarment({ ...garment, name: 'x'.repeat(41) }))).toBe(400);
    expect(status(() => parseGarment({ ...garment, extra: 1 }))).toBe(400);
    expect(status(() => parseGarment([]))).toBe(400);
    expect(parseGarment({ color: '#000000' }, true)).toEqual({ color: '#000000' });
    expect(status(() => parseGarment({}, true))).toBe(400);
  });
  it('takes either an existing garment or a new one when starting', () => {
    expect(parseStart({ clip_id: CLIP, garment_id: GARMENT })).toEqual({ clip_id: CLIP, garment_id: GARMENT });
    expect(parseStart({ clip_id: CLIP, garment })).toEqual({ clip_id: CLIP, garment } as any);
    // Demo clips: the curve seed and how long ago the garment was hung up.
    expect(parseStart({ clip_id: CLIP, garment_id: GARMENT, demo: { seed: 42, elapsed_min: 90 } }))
      .toEqual({ clip_id: CLIP, garment_id: GARMENT, demo: { seed: 42, elapsed_min: 90 } } as any);
    for (const demo of [null, 1, {}, { seed: -1, elapsed_min: 0 }, { seed: 1.5, elapsed_min: 0 }, { seed: 1, elapsed_min: 7 * 1440 + 1 },
      { seed: 1, elapsed_min: 5, start: 1 }, { seed: 2147483648, elapsed_min: 0 }]) {
      expect(status(() => parseStart({ clip_id: CLIP, garment_id: GARMENT, demo }))).toBe(400);
    }
    // No garment = 未指定衣物 (real or demo).
    expect(parseStart({ clip_id: CLIP })).toEqual({ clip_id: CLIP });
    expect(parseStart({ clip_id: CLIP, demo: { seed: 42, elapsed_min: 30 } }))
      .toEqual({ clip_id: CLIP, demo: { seed: 42, elapsed_min: 30 } });
    for (const body of [{ clip_id: CLIP, garment_id: GARMENT, garment }, { garment_id: GARMENT },
      { clip_id: CLIP, garment: { name: 'x' } }, { clip_id: 'c1', garment_id: GARMENT }, { clip_id: CLIP, garment_id: 'g_1' }]) {
      expect(status(() => parseStart(body))).toBe(400);
    }
  });
  it('corrects an ended record: garment and/or times, at most two days', () => {
    const start = '2026-01-01T00:00:00.000Z', end = '2026-01-01T03:00:00.000Z';
    expect(parseRecordPatch({ garment_id: GARMENT })).toEqual({ garment_id: GARMENT });
    expect(parseRecordPatch({ started_at: start, ended_at: end })).toEqual({ started_at: new Date(start), ended_at: new Date(end) });
    expect(parseRecordPatch({ ended_at: end })).toEqual({ ended_at: new Date(end) });
    for (const body of [{}, [], { garment_id: 'g_1' }, { started_at: 'bad' }, { started_at: 1 }, { outcome: 'dry' },
      { started_at: end, ended_at: start }, { started_at: start, ended_at: start },
      { started_at: start, ended_at: '2026-01-03T00:00:01.000Z' }]) {
      expect(status(() => parseRecordPatch(body))).toBe(400);
    }
    expect(status(() => checkRecordTimes(new Date(start), new Date('2026-01-03T00:00:00.000Z')))).toBe(0);
    expect(status(() => checkRecordTimes(new Date(start), new Date(end), new Date('2026-01-01T02:00:00.000Z')))).toBe(400);
  });
  it('only ends a session as dry, early or cancel', () => {
    expect(parseOutcome({ outcome: 'early' })).toBe('early');
    expect(status(() => parseOutcome({ outcome: 'done' }))).toBe(400);
  });
});

describe('Drying API without a database', () => {
  const app = mount('/clothes', clothesApi);
  const send = (method: string, path: string, body?: unknown) => app.request(path, {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  it('answers 503 instead of pretending to succeed', async () => {
    for (const path of ['/clothes/garments', '/clothes/sessions/active', '/clothes/sessions']) {
      expect((await app.request(path)).status).toBe(503);
    }
    expect((await send('POST', '/clothes/garments', garment)).status).toBe(503);
    expect((await send('POST', '/clothes/sessions', { clip_id: CLIP, garment_id: GARMENT })).status).toBe(503);
    expect((await send('POST', `/clothes/sessions/${SESSION}/end`, { outcome: 'dry' })).status).toBe(503);
    expect((await app.request(`/clothes/sessions/${SESSION}`)).status).toBe(503);
    expect((await send('PATCH', `/clothes/sessions/${SESSION}`, { garment_id: GARMENT })).status).toBe(503);
    expect((await send('DELETE', `/clothes/sessions/${SESSION}`)).status).toBe(503);
    expect((await send('DELETE', `/clothes/garments/${GARMENT}`)).status).toBe(503);
  });
  it('rejects bad input before touching the database', async () => {
    expect((await send('POST', '/clothes/garments', { name: 'x' })).status).toBe(400);
    expect((await app.request('/clothes/garments', { method: 'POST', body: '{broken' })).status).toBe(400);
    expect((await send('PATCH', `/clothes/sessions/${SESSION}/garment`, {})).status).toBe(400);
    expect((await send('PATCH', `/clothes/sessions/${SESSION}/garment`, { garment_id: 'g_1' })).status).toBe(400);
    expect((await send('POST', `/clothes/sessions/${SESSION}/end`, { outcome: 'later' })).status).toBe(400);
    expect((await send('PATCH', `/clothes/sessions/${SESSION}`, { outcome: 'dry' })).status).toBe(400);
  });
  it('answers 404 for ids that are not UUIDs, without touching the database', async () => {
    expect((await send('POST', '/clothes/sessions/s_1/end', { outcome: 'dry' })).status).toBe(404);
    expect((await send('PATCH', '/clothes/sessions/s_1/garment', { garment_id: GARMENT })).status).toBe(404);
    expect((await send('PATCH', '/clothes/garments/g_1', { name: '新名字' })).status).toBe(404);
    expect((await send('DELETE', '/clothes/garments/g_1')).status).toBe(404);
    expect((await app.request('/clothes/sessions/s_1')).status).toBe(404);
    expect((await send('PATCH', '/clothes/sessions/s_1', { garment_id: GARMENT })).status).toBe(404);
    expect((await send('DELETE', '/clothes/sessions/s_1')).status).toBe(404);
    for (const query of ['limit=0', 'limit=1001', 'start=bad', 'start=2026-01-02&end=2026-01-01']) {
      expect((await app.request(`/clothes/sessions?${query}`)).status).toBe(400);
    }
  });
});
