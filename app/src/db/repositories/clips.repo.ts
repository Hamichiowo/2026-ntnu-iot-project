// clips (per-clip settings) and their calibrations (clip_dividers, clip_scales).
// Functions that take `tx` run inside the caller's transaction (services decide the transaction).
import { requireSql, type Sql } from '../client';

export const withDrying = <T>(work: (tx: Sql) => Promise<T>): Promise<T> => requireSql('drying').begin(work);

// ===== Device id → clip =====
// The clip a device id belongs to, or null when the device has not been added (claimed) yet: then it
// is listed in unclaimed_devices (firstSeen: this is its first message) and its readings are dropped.
// A clip is added with the code on its QR sticker (claimDevice, services/clothes/claims.service.ts).
const knownDevices = new Map<string, string>();
export async function clipForDevice(deviceId: string): Promise<{ id: string | null; firstSeen: boolean }> {
  const cached = knownDevices.get(deviceId);
  if (cached) return { id: cached, firstSeen: false };
  const sql = requireSql('clothes');
  const id: string | undefined = (await sql`SELECT id FROM clips WHERE device_id = ${deviceId} AND removed_at IS NULL`)[0]?.id;
  if (id) {
    knownDevices.set(deviceId, id);
    return { id, firstSeen: false };
  }
  const rows = await requireSql('claims')`
    INSERT INTO unclaimed_devices (device_id) VALUES (${deviceId})
    ON CONFLICT (device_id) DO UPDATE SET last_seen_at = now()
    RETURNING (xmax = 0) AS inserted`;
  return { id: null, firstSeen: Boolean(rows[0]?.inserted) };
}

export type UnclaimedDevice = { device_id: string; first_seen_at: Date; last_seen_at: Date };
export async function listUnclaimed(): Promise<UnclaimedDevice[]> {
  return requireSql('claims')`SELECT device_id, first_seen_at, last_seen_at FROM unclaimed_devices ORDER BY last_seen_at DESC`;
}
export async function unclaimedDevice(deviceId: string): Promise<UnclaimedDevice | null> {
  return (await requireSql('claims')`SELECT device_id, first_seen_at, last_seen_at FROM unclaimed_devices WHERE device_id = ${deviceId}`)[0] ?? null;
}
export async function clipOfDevice(deviceId: string): Promise<{ id: string; name: string } | null> {
  return (await requireSql('clothes')`SELECT id, name FROM clips WHERE device_id = ${deviceId} AND removed_at IS NULL`)[0] ?? null;
}
export async function claimSecret(): Promise<string> {
  return (await requireSql('claims')`SELECT secret FROM clip_claim_secret`)[0].secret;
}

// Adds a device (its code already checked): a clip removed earlier comes back with its history, else
// it takes over the real clip that has no device yet (the placeholder 衣夾-01 of a new database), else
// a new clip is created. name: null picks the lowest free
// 衣夾-NN. A name another clip has → unique violation (23505) for the caller to report.
export async function claimDevice(deviceId: string, name: string | null): Promise<{ id: string; name: string; created: boolean }> {
  const result = await requireSql('claims').begin(async (tx: Sql) => {
    const existing = (await tx`SELECT id, name, removed_at FROM clips WHERE device_id = ${deviceId} FOR UPDATE`)[0];
    if (existing && !existing.removed_at) return { id: existing.id as string, name: existing.name as string, created: false };
    if (existing) {
      const row = (await tx`UPDATE clips SET removed_at = NULL, name = ${name ?? existing.name}, updated_at = now()
        WHERE id = ${existing.id} RETURNING id, name`)[0] as { id: string; name: string };
      await tx`DELETE FROM unclaimed_devices WHERE device_id = ${deviceId}`;
      return { ...row, created: true };
    }
    const placeholder = (await tx`
      SELECT id, name FROM clips WHERE NOT is_demo AND device_id IS NULL AND removed_at IS NULL ORDER BY created_at, id LIMIT 1 FOR UPDATE`)[0];
    let row: { id: string; name: string };
    if (placeholder) {
      row = (await tx`UPDATE clips SET device_id = ${deviceId}, name = ${name ?? placeholder.name}, updated_at = now()
        WHERE id = ${placeholder.id} RETURNING id, name`)[0] as { id: string; name: string };
    } else {
      let chosen = name;
      if (!chosen) {
        // The lowest 衣夾-NN no clip uses, demo ones included, so two cards never share a name.
        const taken = new Set((await tx`SELECT lower(name) AS name FROM clips`).map((r: { name: string }) => r.name));
        let number = 1;
        while (taken.has(`衣夾-${String(number).padStart(2, '0')}`)) number += 1;
        chosen = `衣夾-${String(number).padStart(2, '0')}`;
      }
      row = (await tx`INSERT INTO clips (name, device_id) VALUES (${chosen}, ${deviceId}) RETURNING id, name`)[0] as { id: string; name: string };
    }
    await tx`DELETE FROM unclaimed_devices WHERE device_id = ${deviceId}`;
    return { ...row, created: true };
  });
  knownDevices.set(deviceId, result.id);
  if (result.created) console.log(`[Clothes] Clip ${result.name} added for device ${deviceId}`);
  return result;
}

export async function clipIdForDevice(deviceId: string): Promise<string | null> {
  return (await clipForDevice(deviceId)).id;
}

// The clip used when a request names none: the first real clip. Null before the drying schema has created it.
export async function defaultClipId(): Promise<string | null> {
  const rows = await requireSql('clothes')`SELECT id FROM clips WHERE NOT is_demo AND removed_at IS NULL ORDER BY created_at, id LIMIT 1`;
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
    FROM clips c WHERE (${includeDemo} OR NOT c.is_demo) AND c.removed_at IS NULL ORDER BY c.is_demo, lower(c.name)`;
}

// The newest readings found by listClipRows (last_id), read at once.
export async function readingsById(ids: string[]): Promise<LastReading[]> {
  if (!ids.length) return [];
  const sql = requireSql('drying');
  return sql`SELECT id, timestamp, hx711_raw, ads1115_raw, touch_raw FROM clothes_raw WHERE id IN ${sql(ids)}`;
}

// ===== One clip (inside a transaction) =====
export async function lockClip(tx: Sql, id: string) {
  const rows = await tx`SELECT name, airbox_id, predict_method, clip_weight_g, is_demo FROM clips WHERE id = ${id}::uuid AND removed_at IS NULL FOR UPDATE`;
  return (rows[0] ?? null) as ClipSettings & { is_demo: boolean } | null;
}

export async function clipIsDemo(tx: Sql, id: string): Promise<boolean | null> {
  const rows = await tx`SELECT is_demo FROM clips WHERE id = ${id}::uuid AND removed_at IS NULL`;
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

// A manual start on a clip in 確認中: returns its hang time and clears it (auto_last_event_at = now,
// as after an automatic start, so the detection does not treat the same hang again).
export async function takePendingHang(tx: Sql, id: string, now: Date): Promise<Date | null> {
  const rows = await tx`SELECT pending_hang_at FROM clips WHERE id = ${id}::uuid AND pending_hang_at IS NOT NULL FOR UPDATE`;
  if (!rows.length) return null;
  await tx`UPDATE clips SET pending_hang_at = NULL, auto_last_event_at = ${now} WHERE id = ${id}::uuid`;
  return new Date(rows[0].pending_hang_at);
}

// Removes a real clip from the account: hidden from the lists, its device unclaimed again (its next
// message lists it), readings, sessions and calibrations kept for scanning it back. Returns false
// while it is drying, else the device id (call forgetDevice with it once the transaction committed).
// Queued firmware updates are cancelled.
export async function removeRealClip(tx: Sql, id: string): Promise<{ deviceId: string | null } | false> {
  if ((await tx`SELECT 1 FROM drying_sessions WHERE clip_id = ${id}::uuid AND ended_at IS NULL`).length) return false;
  const rows = await tx`UPDATE clips SET removed_at = now(), pending_hang_at = NULL, updated_at = now()
    WHERE id = ${id}::uuid RETURNING device_id`;
  // Re-adding a QR device must not restore the previous recipient's notification authorization.
  await tx`DELETE FROM notification_clip_owners WHERE clip_id = ${id}::uuid`;
  await tx`UPDATE app_notification_outbox o SET status='cancelled',lease_until=NULL
    WHERE o.kind='dry' AND o.status IN ('pending','sending') AND EXISTS (
      SELECT 1 FROM drying_sessions s WHERE s.clip_id=${id}::uuid AND 'dry:'||s.id::text=o.event_key
    )`;
  if ((await tx`SELECT to_regclass('firmware_jobs') IS NOT NULL AS ok`)[0]?.ok) {
    await tx`UPDATE firmware_jobs SET state = 'cancelled', updated_at = now() WHERE clip_id = ${id}::uuid AND state IN ('queued', 'downloading')`;
  }
  const deviceId: string | null = rows[0]?.device_id ?? null;
  if (deviceId) knownDevices.delete(deviceId);
  return { deviceId };
}

// Drops a removed clip's device from the cache after the removal committed: a reading that came in
// while it was being removed may have cached the clip again.
export function forgetDevice(deviceId: string | null) {
  if (deviceId) knownDevices.delete(deviceId);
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
