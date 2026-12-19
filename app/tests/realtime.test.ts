import { describe, expect, it } from 'bun:test';
import { EventBus } from '../src/lib/event-bus';
import { createIngest } from '../src/services/clothes/ingest.service';
import { createPredictionWatch } from '../src/services/clothes/predictionWatch';
import { broadcast, initWebSocketBroadcaster, registerClient, unregisterClient, type WsClient } from '../src/ws/broadcaster';

const CLIP = '11111111-1111-4111-8111-111111111111';
const reading = { hx711_raw: 105836, ads1115_raw: 1234, touch_raw: 5678 };

// A browser tab: remembers what it was sent.
function fakeClient(readyState = 1) {
  const sent: any[] = [];
  const client: WsClient & { sent: any[] } = { sent, readyState, send: (data) => { sent.push(JSON.parse(data)); } };
  return client;
}

// Storage stand-ins: insertClothesRaw returns the row as the database would.
function ingestWith(bus: EventBus, options: { fail?: boolean; unclaimed?: 'first' | 'again' } = {}) {
  const stored: unknown[] = [];
  const ingest = createIngest({
    bus,
    clipForDevice: async () => options.unclaimed ? { id: null, firstSeen: options.unclaimed === 'first' } : { id: CLIP, firstSeen: false },
    defaultClipId: async () => CLIP,
    insertClothesRaw: async (raw, receivedAt) => {
      if (options.fail) throw new Error('Clothes database unavailable');
      stored.push(raw);
      return { id: '42', timestamp: receivedAt, ...raw };
    },
  });
  return { ingest, stored };
}

describe('clothes_raw realtime event', () => {
  it('is emitted after the reading is stored, with the server time and the clip id', async () => {
    const bus = new EventBus();
    const events: any[] = [];
    bus.on('clothes_raw', (event) => { events.push(event); });
    const { ingest, stored } = ingestWith(bus);
    const at = new Date('2026-12-05T09:00:00.000Z');
    await ingest(JSON.stringify(reading), at, false, 'FC012CD245E0');
    expect(stored).toHaveLength(1);
    expect(events).toEqual([{ clip_id: CLIP, id: '42', timestamp: '2026-12-05T09:00:00.000Z', ...reading }]);
  });

  it('is not emitted when the reading was not stored, retained or malformed', async () => {
    const bus = new EventBus();
    const events: unknown[] = [];
    bus.on('clothes_raw', (event) => { events.push(event); });
    await expect(ingestWith(bus, { fail: true }).ingest(JSON.stringify(reading), new Date())).rejects.toThrow('unavailable');
    await expect(ingestWith(bus).ingest(JSON.stringify(reading), new Date(), true)).rejects.toThrow('Retained');
    await expect(ingestWith(bus).ingest('{"hx711_raw":1}', new Date())).rejects.toThrow();
    expect(events).toHaveLength(0);
  });

  it('stores nothing from a clip that has not been added, and lists it once on its first message', async () => {
    const bus = new EventBus();
    const order: string[] = [];
    bus.on('drying_changed', (event) => { order.push(`${event.entity}:${event.action}:${event.id}`); });
    bus.on('clothes_raw', () => { order.push('clothes_raw'); });
    const first = ingestWith(bus, { unclaimed: 'first' });
    await first.ingest(JSON.stringify(reading), new Date(), false, 'AABBCCDDEEFF');
    const again = ingestWith(bus, { unclaimed: 'again' });
    await again.ingest(JSON.stringify(reading), new Date(), false, 'AABBCCDDEEFF');
    expect(first.stored).toHaveLength(0);
    expect(again.stored).toHaveLength(0);
    expect(order).toEqual(['clip:create:null']);
  });

  it('reaches every connected tab as a /ws message', async () => {
    const bus = new EventBus();
    const stop = initWebSocketBroadcaster(bus);
    const a = fakeClient(), b = fakeClient();
    registerClient(a); registerClient(b);
    try {
      await ingestWith(bus).ingest(JSON.stringify(reading), new Date('2026-12-05T09:00:00.000Z'));
      const message = { type: 'clothes_raw', clip_id: CLIP, id: '42', timestamp: '2026-12-05T09:00:00.000Z', ...reading };
      expect(a.sent).toEqual([message]);
      expect(b.sent).toEqual([message]);
    } finally {
      unregisterClient(a); unregisterClient(b); stop();
    }
  });
});

describe('/ws broadcaster', () => {
  it('forwards firmware and drying notices and keeps the air box events', () => {
    const bus = new EventBus();
    const stop = initWebSocketBroadcaster(bus);
    const tab = fakeClient();
    registerClient(tab);
    try {
      bus.emit('firmware_update', { reason: 'report', clip_id: CLIP, timestamp: 't' });
      bus.emit('drying_changed', { entity: 'session', action: 'create', id: 'x', timestamp: 't' });
      bus.emit('offline', { device_id: 'BOX', timestamp: 't' });
      expect(tab.sent).toEqual([
        { type: 'firmware_update', reason: 'report', clip_id: CLIP, timestamp: 't' },
        { type: 'drying_changed', entity: 'session', action: 'create', id: 'x', timestamp: 't' },
        { type: 'online', device_id: 'BOX', online: false, timestamp: 't' },
      ]);
    } finally {
      unregisterClient(tab); stop();
    }
  });

  it('drops a closed or failing connection without stopping the others', () => {
    const good = fakeClient();
    const closed = fakeClient(3);
    let closedWith: number | undefined;
    const failing: WsClient = { readyState: 1, send: () => { throw new Error('broken pipe'); }, close: (code) => { closedWith = code; } };
    registerClient(closed); registerClient(failing); registerClient(good);
    try {
      broadcast({ type: 'ping', n: 1 });
      broadcast({ type: 'ping', n: 2 });
      expect(good.sent).toEqual([{ type: 'ping', n: 1 }, { type: 'ping', n: 2 }]);
      expect(closed.sent).toHaveLength(0);
      expect(closedWith).toBe(1011);
    } finally {
      unregisterClient(good); unregisterClient(closed); unregisterClient(failing);
    }
  });

  it('stops broadcasting once unsubscribed', () => {
    const bus = new EventBus();
    const stop = initWebSocketBroadcaster(bus);
    const tab = fakeClient();
    registerClient(tab);
    stop();
    bus.emit('drying_changed', { entity: 'garment', action: 'delete', id: 'x', timestamp: 't' });
    unregisterClient(tab);
    expect(tab.sent).toHaveLength(0);
  });
});

describe('prediction_changed (the predictor writes to the database by itself)', () => {
  const T = new Date('2026-12-07T02:00:00Z').getTime();
  const sig = (over: Record<string, unknown> = {}) => ({
    last_prediction: new Date(T - 30_000), fresh_sessions: 1, enabled: 'true', status_updated: new Date(T - 10_000), last_request: null, ...over,
  }) as any;

  function watchWith(rows: any[]) {
    const bus = new EventBus();
    const events: any[] = [];
    bus.on('prediction_changed', (e) => { events.push(e); });
    let i = 0;
    const check = createPredictionWatch(async () => {
      const row = rows[Math.min(i++, rows.length - 1)];
      if (row instanceof Error) throw row;
      return row;
    }, bus);
    return { check, events };
  }

  it('says nothing on the first read or while nothing changes', async () => {
    const { check, events } = watchWith([sig(), sig()]);
    await check(T); await check(T + 1000);
    expect(events).toEqual([]);
  });

  it('asks for active sessions on a new prediction, a stale one or the switch, and for the status on a heartbeat', async () => {
    const { check, events } = watchWith([
      sig(), sig({ last_prediction: new Date(T) }), sig({ last_prediction: new Date(T), fresh_sessions: 0 }),
      sig({ last_prediction: new Date(T), fresh_sessions: 0, status_updated: new Date(T + 50_000) }),
    ]);
    for (let k = 0; k < 4; k++) await check(T + k * 20_000);
    expect(events.map(({ sessions, status }) => ({ sessions, status }))).toEqual([
      { sessions: true, status: false }, { sessions: true, status: false }, { sessions: false, status: true },
    ]);
  });

  it('notices the predictor going offline without a new heartbeat', async () => {
    const { check, events } = watchWith([sig()]);
    await check(T);
    await check(T + 4 * 60_000);
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe(true);
  });

  it('skips a failed read instead of guessing', async () => {
    const { check, events } = watchWith([sig(), new Error('Prediction database unavailable'), sig()]);
    await check(T); await check(T + 1); await check(T + 2);
    expect(events).toEqual([]);
  });

  it('reaches the tabs as a /ws message', () => {
    const bus = new EventBus();
    const stop = initWebSocketBroadcaster(bus);
    const tab = fakeClient();
    registerClient(tab);
    bus.emit('prediction_changed', { sessions: true, status: false, timestamp: '2026-12-07T02:00:00.000Z' });
    unregisterClient(tab); stop();
    expect(tab.sent).toEqual([{ type: 'prediction_changed', sessions: true, status: false, timestamp: '2026-12-07T02:00:00.000Z' }]);
  });
});
