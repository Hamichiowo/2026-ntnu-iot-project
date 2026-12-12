// clips (per-clip settings) and their calibrations (clip_dividers, clip_scales).
// Functions that take `tx` run inside the caller's transaction (services decide the transaction).
import { requireSql, type Sql } from '../client';

export const withDrying = <T>(work: (tx: Sql) => Promise<T>): Promise<T> => requireSql('drying').begin(work);

// ===== Device id → clip =====
// The clip a device id belongs to. An id seen for the first time takes over the real clip that has
// no device yet (the placeholder 衣夾-01, or the clip that owns the readings from before clips had
// ids); when there is none, a new clip is created. Names can be changed on the dashboard.
const knownDevices = new Map<string, string>();
// created: this call registered the device (took over the placeholder clip or made a new one).
export async function clipForDevice(deviceId: string): Promise<{ id: string; created: boolean }> {
  const cached = knownDevices.get(deviceId);
  if (cached) return { id: cached, created: false };
  const sql = requireSql('clothes');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      let created = false;
      let id: string | undefined = (await sql`SELECT id FROM clips WHERE device_id = ${deviceId}`)[0]?.id;
      if (!id) {
        id = (await sql`
          UPDATE clips SET device_id = ${deviceId}, updated_at = now()
          WHERE device_id IS NULL AND id = (SELECT id FROM clips WHERE NOT is_demo AND device_id IS NULL ORDER BY created_at, id LIMIT 1)
          RETURNING id`)[0]?.id;
        created = Boolean(id);
      }
      if (!id) {
        // The lowest 衣夾-NN no clip uses, demo ones included, so two cards never share a name.
        const taken = new Set((await sql`SELECT lower(name) AS name FROM clips`).map((row: { name: string }) => row.name));
        let number = 1;
        while (taken.has(`衣夾-${String(number).padStart(2, '0')}`)) number += 1;
        const name = `衣夾-${String(number).padStart(2, '0')}`;
        id = (await sql`INSERT INTO clips (name, device_id) VALUES (${name}, ${deviceId}) RETURNING id`)[0].id as string;
        created = true;
        console.log(`[Clothes] New clip ${name} registered for device ${deviceId}`);
      }
      knownDevices.set(deviceId, id!);
      return { id: id!, created };
    } catch (error: any) {
      // Unique violation: another message registered this device, or the name is taken. Look again.
      if ((error?.errno ?? error?.code) !== '23505') throw error;
    }
  }
  throw new Error(`Clip for device ${deviceId} could not be registered`);
}

export async function clipIdForDevice(deviceId: string): Promise<string> {
  return (await clipForDevice(deviceId)).id;
}

// The clip used when a request names none: the first real clip. Null before the drying schema has created it.
export async function defaultClipId(): Promise<string | null> {
  const rows = await requireSql('clothes')`SELECT id FROM clips WHERE NOT is_demo ORDER BY created_at, id LIMIT 1`;
  return rows[0]?.id ?? null;
}

// The air box a clip is set to (clips.airbox_id); null when it has none or the clip does not exist.
export async function clipAirboxSetting(clipId: string): Promise<string | null> {
  const rows = await requireSql('clothes')`SELECT airbox_id FROM clips WHERE id = ${clipId}::uuid`;
  return rows[0]?.airbox_id ?? null;
}

// ===== Clip list =====
export type ClipRow = {
  id: string; name: string; device_id: string | null; airbox_id: string | null; predict_method: string;
  clip_weight_g: number | string | null; is_demo: boolean; created_at: Date; updated_at: Date; last_id: string | null;
  pending_hang_at: Date | null;
};
export type LastReading = { id: string; timestamp: Date; hx711_raw: number | null; ads1115_raw: number | null; touch_raw: number | null };

export async function listClipRows(includeDemo: boolean): Promise<ClipRow[]> {
  return requireSql('drying')`
    SELECT c.id, c.name, c.device_id, c.airbox_id, c.predict_method, c.clip_weight_g, c.is_demo, c.created_at, c.updated_at, c.pending_hang_at,
      (SELECT r.id FROM clothes_raw r WHERE r.clip_id = c.id ORDER BY r.timestamp DESC, r.id DESC LIMIT 1) AS last_id
    FROM clips c WHERE ${includeDemo} OR NOT c.is_demo ORDER BY c.is_demo, lower(c.name)`;
}

// The newest readings found by listClipRows (last_id), read at once.
export async function readingsById(ids: string[]): Promise<LastReading[]> {
  if (!ids.length) return [];
  const sql = requireSql('drying');
  return sql`SELECT id, timestamp, hx711_raw, ads1115_raw, touch_raw FROM clothes_raw WHERE id IN ${sql(ids)}`;
}

// ===== One clip (inside a transaction) =====
export async function lockClip(tx: Sql, id: string) {
  const rows = await tx`SELECT name, airbox_id, predict_method, clip_weight_g, is_demo FROM clips WHERE id = ${id}::uuid FOR UPDATE`;
  return (rows[0] ?? null) as ClipSettings & { is_demo: boolean } | null;
}

export async function clipIsDemo(tx: Sql, id: string): Promise<boolean | null> {
  const rows = await tx`SELECT is_demo FROM clips WHERE id = ${id}::uuid`;
  return rows.length ? rows[0].is_demo : null;
}

// Names repeat neither among real nor among demo rows (case and surrounding spaces ignored).
export async function clipNameTaken(tx: Sql, name: string, isDemo: boolean, exceptId: string | null = null): Promise<boolean> {
  const rows = await tx`SELECT 1 FROM clips WHERE lower(name) = lower(${name}) AND is_demo = ${isDemo} AND id IS DISTINCT FROM ${exceptId}::uuid`;
  return rows.length > 0;
}

export type ClipSettings = { name: string; airbox_id: string | null; predict_method: string; clip_weight_g: number | string | null };

export async function updateClipRow(tx: Sql, id: string, next: ClipSettings) {
  const rows = await tx`
    UPDATE clips SET name = ${next.name}, airbox_id = ${next.airbox_id}, predict_method = ${next.predict_method},
      clip_weight_g = ${next.clip_weight_g}, updated_at = now()
    WHERE id = ${id}::uuid
    RETURNING id, name, device_id, airbox_id, predict_method, clip_weight_g, is_demo, created_at, updated_at`;
  return rows[0];
}

// A demo clip and its demo sessions.
export async function deleteDemoClip(tx: Sql, id: string) {
  await tx`DELETE FROM drying_sessions WHERE clip_id = ${id}::uuid AND is_demo`;
  await tx`DELETE FROM clips WHERE id = ${id}::uuid`;
}

// ===== Calibrations =====
export type DividerRow = { id: string; clip_id?: string; since: Date | string; divider_ohm: number; open_count: number };
export type ScaleRow = { id: string; clip_id?: string; since: Date | string; tare_count: number; counts_per_gram: number };

const toScale = (row: any): ScaleRow => ({ id: row.id, since: row.since, tare_count: row.tare_count, counts_per_gram: Number(row.counts_per_gram) });

// Every clip's settings, oldest first (for the clip list).
export async function allDividers(): Promise<DividerRow[]> {
  return requireSql('calibration')`SELECT id, clip_id, since, divider_ohm, open_count FROM clip_dividers ORDER BY since`;
}

export async function allScales(): Promise<(ScaleRow & { clip_id: string })[]> {
  const rows = await requireSql('calibration')`SELECT id, clip_id, since, tare_count, counts_per_gram FROM clip_scales ORDER BY since`;
  return rows.map((row: any) => ({ ...toScale(row), clip_id: row.clip_id }));
}

export async function clipDividers(clipId: string): Promise<DividerRow[]> {
  return requireSql('calibration')`
    SELECT id, since, divider_ohm, open_count FROM clip_dividers WHERE clip_id = ${clipId}::uuid ORDER BY since`;
}

export async function clipScales(clipId: string): Promise<ScaleRow[]> {
  const rows = await requireSql('calibration')`
    SELECT id, since, tare_count, counts_per_gram FROM clip_scales WHERE clip_id = ${clipId}::uuid ORDER BY since`;
  return rows.map(toScale);
}

export async function insertDivider(clipId: string, divider: { since: Date | string; divider_ohm: number; open_count: number }) {
  await requireSql('calibration')`
    INSERT INTO clip_dividers (clip_id, since, divider_ohm, open_count)
    VALUES (${clipId}::uuid, ${divider.since}, ${divider.divider_ohm}, ${divider.open_count})`;
}

export async function insertScale(clipId: string, scale: { since: Date | string; tare_count: number; counts_per_gram: number }) {
  await requireSql('calibration')`
    INSERT INTO clip_scales (clip_id, since, tare_count, counts_per_gram)
    VALUES (${clipId}::uuid, ${scale.since}, ${scale.tare_count}, ${scale.counts_per_gram})`;
}

// True when a row was deleted.
export async function deleteDividerRow(clipId: string, dividerId: string): Promise<boolean> {
  const rows = await requireSql('calibration')`
    DELETE FROM clip_dividers WHERE id = ${dividerId}::uuid AND clip_id = ${clipId}::uuid RETURNING id`;
  return rows.length > 0;
}

export async function deleteScaleRow(clipId: string, scaleId: string): Promise<boolean> {
  const rows = await requireSql('calibration')`
    DELETE FROM clip_scales WHERE id = ${scaleId}::uuid AND clip_id = ${clipId}::uuid RETURNING id`;
  return rows.length > 0;
}

export async function clipDemoFlag(clipId: string): Promise<boolean | null> {
  return clipIsDemo(requireSql('drying'), clipId);
}
