import { createHash } from 'node:crypto';
import type { AuthUser } from '../auth/session.service';
import { requireCandidateGarment, storeCandidate } from '../../db/repositories/training-candidates.repo';
import { CandidateError } from '../../lib/candidate-error';
export { CandidateError } from '../../lib/candidate-error';
export { candidateImage, listCandidates, exportCandidates, reviewCandidate, withdrawCandidate } from '../../db/repositories/training-candidates.repo';
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const LABELS = ['sweater', 'tee', 'face_towel', 'light_jacket', 'long_sleeve', 'other'];
export interface CandidateDraft {
  garmentId: string; photo: File; modelLabel: string | null; modelScore: number | null; modelVersion: string | null;
}
export function parseCandidate(form: FormData): CandidateDraft {
  const allowed = ['garment_id', 'photo', 'consent', 'model_label', 'model_score', 'model_version'];
  for (const key of form.keys()) if (!allowed.includes(key) || form.getAll(key).length !== 1) throw new CandidateError(400, '候選欄位不正確');
  if (form.get('consent') !== 'true') throw new CandidateError(400, '請明確同意提供照片供非商業訓練審核');
  const garmentId = form.get('garment_id');
  if (typeof garmentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(garmentId)) throw new CandidateError(400, '衣物編號格式錯誤');
  const photo = form.get('photo');
  if (!(photo instanceof File) || !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) throw new CandidateError(400, '只接受 JPEG、PNG、WebP 照片');
  if (photo.size === 0 || photo.size > MAX_PHOTO_BYTES) throw new CandidateError(413, '照片大小須為 1 byte 至 8 MiB');
  const label = form.get('model_label'), score = form.get('model_score'), version = form.get('model_version');
  const modelLabel = label === null || label === '' ? null : typeof label === 'string' && LABELS.includes(label) ? label : undefined;
  const modelScore = score === null || score === '' ? null : typeof score === 'string' ? Number(score) : NaN;
  if (modelLabel === undefined || (modelScore !== null && (!Number.isFinite(modelScore) || modelScore < 0 || modelScore > 1)) || (modelLabel === null) !== (modelScore === null)) throw new CandidateError(400, '模型紀錄格式錯誤');
  if (version !== null && (typeof version !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(version))) throw new CandidateError(400, '模型版本格式錯誤');
  return { garmentId, photo, modelLabel, modelScore, modelVersion: version as string | null };
}
async function sanitize(raw: Uint8Array) {
  const endpoint = process.env.CANDIDATE_GUARD_URL;
  if (!endpoint) throw new CandidateError(503, '影像安全檢查服務尚未啟用');
  let response: Response;
  try { response = await fetch(`${endpoint}/sanitize`, { method: 'POST', body: raw, headers: { 'Content-Type': 'application/octet-stream' }, signal: AbortSignal.timeout(45000) }); }
  catch { throw new CandidateError(503, '影像安全檢查暫時不可用，照片沒有入庫'); }
  if (response.status === 429) throw new CandidateError(429, '影像檢查忙碌，請稍後重試');
  if (response.status === 422 || response.status === 413 || response.status === 400) throw new CandidateError(422, '照片未通過格式、尺寸或安全檢查，沒有入庫');
  if (!response.ok || Number(response.headers.get('content-length')) > 1024 * 1024) throw new CandidateError(503, '影像安全檢查無法確認結果');
  const reader = response.body?.getReader();
  if (!reader) throw new CandidateError(503, '影像檢查回應無效');
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024 * 1024) { await reader.cancel(); throw new CandidateError(503, '影像檢查回應過大'); }
    chunks.push(value);
  }
  const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new CandidateError(503, '影像檢查回應無效');
  const result = body as Record<string, unknown>;
  if (typeof result.image !== 'string' || result.image.length > 710000 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(result.image)) throw new CandidateError(503, '影像檢查回應無效');
  const image = Buffer.from(result.image, 'base64');
  if (image.length < 3 || image.length > 524288 || image[0] !== 255 || image[1] !== 216 || image[2] !== 255 ||
      typeof result.width !== 'number' || !Number.isInteger(result.width) || result.width < 1 || result.width > 512 || typeof result.height !== 'number' || !Number.isInteger(result.height) || result.height < 1 || result.height > 512 ||
      typeof result.dhash !== "string" || !/^[a-f0-9]{16}$/.test(result.dhash) || typeof result.scanner !== 'string' || !result.scanner.startsWith('ClamAV ') || result.scanner.length > 200 ||
      createHash('sha256').update(image).digest('hex') !== result.sha256) throw new CandidateError(503, '影像檢查回應無效');
  return { image, sha: result.sha256 as string, dhash: result.dhash as string, width: result.width as number, height: result.height as number, scanner: result.scanner as string };
}
export type CleanPhoto = Awaited<ReturnType<typeof sanitize>>;
export async function submitCandidate(actor: AuthUser, draft: CandidateDraft) {
  await requireCandidateGarment(draft.garmentId);
  const raw = new Uint8Array(await draft.photo.arrayBuffer());
  const original = createHash('sha256').update(raw).digest('hex');
  const clean = await sanitize(raw);
  return storeCandidate(actor, draft, clean, original);
}
