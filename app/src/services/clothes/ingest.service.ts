// A clip reading arriving on MQTT → clothes_raw → `clothes_raw` event (→ /ws). The time is the
// arrival time on the server. A clip that has not been added yet (claimed with its QR sticker) is only
// listed as unclaimed: its readings are not stored.
import { parseClothesRaw, type ClothesRaw } from './validation';
import { clipForDevice, defaultClipId } from '../../db/repositories/clips.repo';
import { insertClothesRaw, type RawRow } from '../../db/repositories/clothes-raw.repo';
import { globalEventBus, type EventBus } from '../../lib/event-bus';

// Shown on GET /clothes/latest as ingestion_error.
export const ingestState = { lastError: null as string | null };

export interface IngestDeps {
  clipForDevice: (deviceId: string) => Promise<{ id: string | null; firstSeen: boolean }>;
  defaultClipId: () => Promise<string | null>;
  insertClothesRaw: (raw: ClothesRaw, receivedAt: Date, clipId: string) => Promise<RawRow>;
  bus: EventBus;
}

// The ingest function with its storage and event bus; tests pass their own (no database needed).
export function createIngest(deps: IngestDeps) {
  let pending = 0;
  // deviceId: the id in the clip's topic; null for the shared topic of firmware before 0.5.0.
  return async function ingestClothesRaw(message: string, receivedAt: Date, retained = false, deviceId: string | null = null): Promise<void> {
    // A retained message may be old; arrival time must not make it appear newly measured.
    if (retained) throw new Error('Retained clothes telemetry is not accepted');
    const raw = parseClothesRaw(message);
    if (pending >= 16) throw new Error('Clothes ingestion busy; record dropped');
    pending++;
    let row: RawRow;
    let clipId: string | null;
    try {
      if (deviceId) {
        const found = await deps.clipForDevice(deviceId);
        if (!found.id) {
          // Not added yet: the device pages list it under 新增衣夾 (announced once, on its first message).
          if (found.firstSeen) deps.bus.emit('drying_changed', { entity: 'clip', action: 'create', id: null, timestamp: new Date().toISOString() });
          ingestState.lastError = null;
          return;
        }
        clipId = found.id;
      } else clipId = await deps.defaultClipId();
      if (!clipId) throw new Error('No clip to store the reading for');
      row = await deps.insertClothesRaw(raw, receivedAt, clipId);
      ingestState.lastError = null;
    } catch (error) {
      ingestState.lastError = 'Database write failed';
      throw error;
    } finally {
      pending--;
    }
    // Only a stored reading is announced, so the page never shows one that is not in the database.
    deps.bus.emit('clothes_raw', {
      clip_id: clipId, id: String(row.id), timestamp: new Date(row.timestamp).toISOString(),
      hx711_raw: row.hx711_raw, ads1115_raw: row.ads1115_raw, touch_raw: row.touch_raw,
    });
  };
}

export const ingestClothesRaw = createIngest({ clipForDevice, defaultClipId, insertClothesRaw, bus: globalEventBus });
