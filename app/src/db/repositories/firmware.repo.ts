// firmware_images, firmware_jobs and clip_firmware (see services/clothes/firmware.service.ts).
import { requireSql } from '../client';

export async function insertImage(image: {
  filename: string; version: string; project: string; built: string; elf_sha: string; size: number; token: string; base64: string;
}) {
  // bytea goes in and out as base64 so it does not depend on the driver's binary handling.
  const rows = await requireSql('firmware')`
    INSERT INTO firmware_images (filename, version, project, built, elf_sha, size, token, data)
    VALUES (${image.filename}, ${image.version}, ${image.project}, ${image.built}, ${image.elf_sha}, ${image.size},
            ${image.token}, decode(${image.base64}, 'base64'))
    ON CONFLICT (elf_sha) DO UPDATE SET filename = EXCLUDED.filename
    RETURNING id, filename, version, project, built, elf_sha, size, uploaded_at`;
  return rows[0];
}

export async function imageWithData(id: string): Promise<{ token: string; data: string } | null> {
  const rows = await requireSql('firmware')`SELECT token, encode(data, 'base64') AS data FROM firmware_images WHERE id = ${id}::uuid`;
  return rows[0] ?? null;
}

export async function imageForRollout(id: string): Promise<{ id: string; elf_sha: string; size: number; token: string } | null> {
  const rows = await requireSql('firmware')`SELECT id, elf_sha, size, token FROM firmware_images WHERE id = ${id}::uuid`;
  return rows[0] ?? null;
}

// Images (without their bytes), recent jobs and what each clip says it runs.
export async function firmwareOverview() {
  const sql = requireSql('firmware');
  const images = await sql`
    SELECT id, filename, version, project, built, elf_sha, size, uploaded_at FROM firmware_images
    ORDER BY uploaded_at DESC LIMIT 20`;
  const jobs = await sql`
    SELECT j.id, j.clip_id, c.name AS clip_name, j.image_id, i.version, j.state, j.progress, j.detail, j.created_at, j.updated_at
    FROM firmware_jobs j JOIN clips c ON c.id = j.clip_id JOIN firmware_images i ON i.id = j.image_id
    ORDER BY j.created_at DESC LIMIT 40`;
  const clips = await sql`SELECT clip_id, version, elf_sha, reported_at FROM clip_firmware`;
  return { images, jobs, clips };
}

// Real clips with the image each last reported running.
export async function realClipsWithFirmware(): Promise<Array<{ id: string; device_id: string | null; elf_sha: string | null }>> {
  return requireSql('firmware')`
    SELECT c.id, c.device_id, f.elf_sha FROM clips c LEFT JOIN clip_firmware f ON f.clip_id = c.id
    WHERE NOT c.is_demo AND c.removed_at IS NULL`;
}

// Replaces the clip's update under way (if any) with a new queued job.
export async function queueJob(clipId: string, imageId: string) {
  const sql = requireSql('firmware');
  await sql`UPDATE firmware_jobs SET state = 'cancelled', updated_at = now() WHERE clip_id = ${clipId}::uuid AND state IN ('queued', 'downloading')`;
  await sql`INSERT INTO firmware_jobs (clip_id, image_id) VALUES (${clipId}::uuid, ${imageId}::uuid)`;
}

// Cancels a queued job; returns the device id of its clip, or undefined when no queued job matched.
export async function cancelQueuedJob(jobId: string): Promise<{ device_id: string | null; clip_id: string } | undefined> {
  const rows = await requireSql('firmware')`
    UPDATE firmware_jobs j SET state = 'cancelled', updated_at = now() FROM clips c
    WHERE j.id = ${jobId}::uuid AND j.state = 'queued' AND c.id = j.clip_id RETURNING c.device_id, c.id AS clip_id`;
  return rows[0];
}

export async function jobExists(jobId: string): Promise<boolean> {
  return (await requireSql('firmware')`SELECT 1 FROM firmware_jobs WHERE id = ${jobId}::uuid`).length > 0;
}

export async function saveClipFirmware(clipId: string, version: string, sha: string, at: Date) {
  await requireSql('firmware')`
    INSERT INTO clip_firmware (clip_id, version, elf_sha, reported_at) VALUES (${clipId}::uuid, ${version}, ${sha}, ${at})
    ON CONFLICT (clip_id) DO UPDATE SET version = EXCLUDED.version, elf_sha = EXCLUDED.elf_sha, reported_at = EXCLUDED.reported_at`;
}

export async function activeJobOfClip(clipId: string): Promise<{ id: string; elf_sha: string } | null> {
  const rows = await requireSql('firmware')`
    SELECT j.id, i.elf_sha FROM firmware_jobs j JOIN firmware_images i ON i.id = j.image_id
    WHERE j.clip_id = ${clipId}::uuid AND j.state IN ('queued', 'downloading')`;
  return rows[0] ?? null;
}

export async function markJobDone(jobId: string, at: Date) {
  await requireSql('firmware')`UPDATE firmware_jobs SET state = 'done', progress = 100, detail = NULL, updated_at = ${at} WHERE id = ${jobId}::uuid`;
}

export async function markJobDownloading(jobId: string, progress: number, at: Date) {
  await requireSql('firmware')`UPDATE firmware_jobs SET state = 'downloading', progress = ${progress}, updated_at = ${at} WHERE id = ${jobId}::uuid`;
}

export async function markJobFailed(jobId: string, detail: string, at: Date) {
  await requireSql('firmware')`UPDATE firmware_jobs SET state = 'failed', detail = ${detail}, updated_at = ${at} WHERE id = ${jobId}::uuid`;
}
