import { dbClient } from '../client';
import type { AuthUser } from '../../services/auth/session.service';
import type { CandidateDraft, CleanPhoto } from '../../services/clothes/training-candidates.service';
import { CandidateError } from '../../lib/candidate-error';
export const CANDIDATE_CONSENT = 'noncommercial-photo-training-20261213-v1';
const MAX_POOL_BYTES = 512 * 1024 * 1024;
function database() {
  if (!dbClient.isConnected()) throw new CandidateError(503, '候選資料庫暫時不可用');
  return dbClient.sql;
}
export async function requireCandidateGarment(id: string) {
  const sql = database();
  if (!(await sql`SELECT id FROM garments WHERE id=${id}::uuid`).length) throw new CandidateError(404, '衣物不存在');
}
export async function storeCandidate(actor: AuthUser, draft: CandidateDraft, clean: CleanPhoto, original: string) {
  const sql = database();
  return sql.begin(async (tx: any) => {
    await tx`SELECT pg_advisory_xact_lock(917019)`;
    const garments = await tx`SELECT style FROM garments WHERE id = ${draft.garmentId}::uuid FOR UPDATE`;
    if (!garments.length) throw new CandidateError(404, '衣物已刪除，照片沒有入庫');
    const existing = await tx`SELECT id, user_style, training_label, status, revision FROM training_candidates WHERE garment_id = ${draft.garmentId}::uuid AND submitted_by = ${actor.id} AND image_sha256 = ${clean.sha}`;
    if (existing.length) return { candidate: existing[0], duplicate: true };
    const quota = (await tx`SELECT count(*)::int AS total, COALESCE(sum(image_bytes),0)::bigint AS bytes,
      count(*) FILTER (WHERE submitted_by=${actor.id})::int AS own,
      count(*) FILTER (WHERE submitted_by=${actor.id} AND garment_id=${draft.garmentId}::uuid)::int AS garment FROM training_candidates`)[0];
    if (quota.total >= 5000 || Number(quota.bytes) + clean.image.length > MAX_POOL_BYTES || quota.own >= 2000 || quota.garment >= 20) throw new CandidateError(409, '候選容量已達限制，請先撤回不需要的照片或請管理員整理');
    const rows = await tx`INSERT INTO training_candidates (garment_id, submitted_by, consent_version, user_style, training_label,
      model_label, model_score, model_version, image, image_sha256, original_sha256, perceptual_hash, width, height, scanner_version)
      VALUES (${draft.garmentId}::uuid, ${actor.id}, ${CANDIDATE_CONSENT}, ${garments[0].style}, training_candidate_label(${garments[0].style}),
      ${draft.modelLabel}, ${draft.modelScore}, ${draft.modelVersion}, ${clean.image}, ${clean.sha}, ${original}, ${clean.dhash}, ${clean.width}, ${clean.height}, ${clean.scanner})
      RETURNING id, user_style, training_label, status, revision`;
    return { candidate: rows[0], duplicate: false };
  });
}
export async function listCandidates(actor: AuthUser, status: string, offset: number) {
  const sql = database(), admin = actor.role === 'administrator';
  const rows = await sql`SELECT c.id, c.garment_id, g.name AS garment_name, g.is_demo, c.submitted_by, u.username AS submitter,
    c.user_style, c.training_label, c.model_label, c.model_score, c.model_version, c.status, c.revision, c.review_note,
    c.created_at, c.updated_at, c.scanned_at, c.scanner_version, c.width, c.height, c.image_bytes,
    c.image_sha256, c.perceptual_hash, c.consent_version
    FROM training_candidates c JOIN garments g ON g.id=c.garment_id JOIN users u ON u.id=c.submitted_by
    WHERE (${admin} OR c.submitted_by=${actor.id}) AND (${status}='all' OR c.status=${status})
    ORDER BY c.created_at DESC,c.id DESC LIMIT 25 OFFSET ${offset}`;
  const stats = await sql`SELECT status, COALESCE(training_label,'unmapped') AS label, count(*)::int AS count
    FROM training_candidates WHERE ${admin} OR submitted_by=${actor.id} GROUP BY status,training_label ORDER BY status,training_label`;
  return { candidates: rows.slice(0,24), has_more: rows.length > 24, stats };
}
export async function candidateImage(actor: AuthUser, id: string, revision: number | null, approvedOnly: boolean) {
  const sql = database();
  const rows = await sql`SELECT image, revision, status FROM training_candidates WHERE id=${id}::uuid AND (${actor.role === 'administrator'} OR submitted_by=${actor.id})`;
  if (!rows.length) throw new CandidateError(404, '找不到候選照片');
  if ((revision !== null && rows[0].revision !== revision) || (approvedOnly && rows[0].status !== 'approved')) throw new CandidateError(409, '候選已變更或撤回核准，請重新取得清單');
  return new Uint8Array(rows[0].image);
}
export async function reviewCandidate(actor: AuthUser, id: string, decision: 'approve' | 'reject', revision: number, note: string) {
  if (actor.role !== 'administrator') throw new CandidateError(403, '只有管理員可以審核');
  const sql = database();
  try {
    const rows = await sql`UPDATE training_candidates SET status=${decision === 'approve' ? 'approved' : 'rejected'},
      reviewed_by=${actor.id}, reviewed_at=now(), review_note=${note}, revision=revision+1, updated_at=now()
      WHERE id=${id}::uuid AND revision=${revision} AND (${decision !== 'approve'} OR training_label IS NOT NULL)
      RETURNING id,status,revision`;
    if (!rows.length) throw new CandidateError(409, '候選已變更、刪除或尚未對應模型分類，請重整後再審核');
    return rows[0];
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'errno' in error && error.errno === '23505') throw new CandidateError(409, '相同圖片已有核准候選，不可重複核准');
    throw error;
  }
}
export async function withdrawCandidate(actor: AuthUser, id: string) {
  const rows = await database()`DELETE FROM training_candidates WHERE id=${id}::uuid AND (${actor.role === 'administrator'} OR submitted_by=${actor.id}) RETURNING id`;
  if (!rows.length) throw new CandidateError(404, '找不到可撤回的候選照片');
}
export async function exportCandidates(actor: AuthUser) {
  if (actor.role !== 'administrator') throw new CandidateError(403, '只有管理員可以匯出核准清單');
  const rows = await database()`SELECT id, garment_id, user_style, training_label, revision, image_sha256, perceptual_hash,
    scanner_version, scanned_at, consent_version, consented_at FROM training_candidates
    WHERE status='approved' AND training_label IS NOT NULL ORDER BY created_at,id`;
  return { exported_at: new Date().toISOString(), policy: 'Non-commercial research only. Revalidate revisions and consent before training; balance classes and group by garment_id. No automatic training.',
    candidates: rows.map((row: { id: string; revision: number }) => ({ ...row, image_url: `/api/v1/clothes/training-candidates/${row.id}/image?revision=${row.revision}&approved=1` })) };
}
