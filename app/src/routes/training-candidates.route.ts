import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { currentSession } from '../services/auth/session.service';
import type { AuthUser } from '../services/auth/session.service';
import { isUuid } from '../lib/validation';
import { CandidateError, candidateImage, exportCandidates, listCandidates, parseCandidate, reviewCandidate, submitCandidate, withdrawCandidate } from '../services/clothes/training-candidates.service';

export const trainingCandidatesRoute = new Hono();
const attempts = new Map<number, { at: number; count: number }>();
let inFlight = 0;
async function handle(c: Context, work: (actor: AuthUser) => Promise<Response>) {
  const actor = currentSession(c)?.user;
  if (!actor) return c.json({ success: false, error: 'Unauthorized' }, 401);
  try { return await work(actor); }
  catch (error) {
    if (error instanceof CandidateError) return c.json({ success: false, error: error.message }, error.status);
    console.error('[TrainingCandidates] Operation failed'); // Never log photo bytes or SQL values.
    return c.json({ success: false, error: '候選服務暫時不可用，請稍後重試' }, 503);
  }
}
const idOf = (c: Context) => {
  const id = c.req.param('id');
  if (!isUuid(id)) throw new CandidateError(400, '候選編號格式錯誤');
  return id;
};
trainingCandidatesRoute.post('/', async (c, next) => {
  const actor = currentSession(c)?.user;
  if (!actor) return c.json({ success: false, error: 'Unauthorized' }, 401);
  if (actor.role === 'viewer') return c.json({ success: false, error: '權限不足' }, 403);
  const now = Date.now(), previous = attempts.get(actor.id);
  const rate = previous && now - previous.at < 60000 ? previous : { at: now, count: 0 };
  if (rate.count >= 6 || inFlight >= 2) return c.json({ success: false, error: '照片上傳過於頻繁或掃描忙碌，請稍後重試' }, 429);
  rate.count++; attempts.set(actor.id, rate);
  for (const [id, entry] of attempts) if (now - entry.at >= 60000) attempts.delete(id);
  inFlight++;
  try { await next(); } finally { inFlight--; }
}, bodyLimit({ maxSize: 9 * 1024 * 1024, onError: c => c.json({ success: false, error: '上傳內容超過限制' }, 413) }), c => handle(c, async actor => {
  let form: FormData;
  try { form = await c.req.formData(); } catch { throw new CandidateError(400, '照片上傳格式錯誤'); }
  return c.json({ success: true, ...await submitCandidate(actor, parseCandidate(form)) }, 201);
}));
trainingCandidatesRoute.get('/', c => handle(c, async actor => {
  const status = c.req.query('status') ?? 'pending', offset = Number(c.req.query('offset') ?? 0);
  if (!['all','pending','approved','rejected'].includes(status) || !Number.isSafeInteger(offset) || offset < 0 || offset > 5000) throw new CandidateError(400, '清單篩選格式錯誤');
  return c.json({ success: true, ...await listCandidates(actor, status, offset) });
}));
trainingCandidatesRoute.get('/export', c => handle(c, async actor => {
  c.header('Content-Disposition', 'attachment; filename="approved-training-candidates.json"');
  return c.json({ success: true, ...await exportCandidates(actor) });
}));
trainingCandidatesRoute.get('/:id/image', c => handle(c, async actor => {
  const id = idOf(c), rawRevision = c.req.query('revision'), approved = c.req.query('approved');
  const revision = rawRevision === undefined ? null : Number(rawRevision);
  if ((revision !== null && (!Number.isSafeInteger(revision) || revision < 1)) || (approved !== undefined && approved !== '1')) throw new CandidateError(400, '照片版本格式錯誤');
  const image = await candidateImage(actor, id, revision, approved === '1');
  return new Response(image, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Disposition': `inline; filename="candidate-${id}.jpg"` } });
}));
trainingCandidatesRoute.post('/:id/review', bodyLimit({ maxSize: 4096 }), c => handle(c, async actor => {
  const id = idOf(c);
  if (actor.role !== 'administrator') throw new CandidateError(403, '只有管理員可以審核');
  let body: unknown;
  try { body = await c.req.json(); } catch { throw new CandidateError(400, '審核內容須為 JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new CandidateError(400, '審核內容格式錯誤');
  const data = body as Record<string, unknown>;
  if (Object.keys(data).some(key => !['decision','revision','note'].includes(key)) || !['approve','reject'].includes(String(data.decision)) ||
      typeof data.revision !== 'number' || !Number.isSafeInteger(data.revision) || data.revision < 1 ||
      (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 500))) throw new CandidateError(400, '審核內容格式錯誤');
  return c.json({ success: true, candidate: await reviewCandidate(actor, id, data.decision as 'approve' | 'reject', data.revision, (data.note as string | undefined) ?? '') });
}));
trainingCandidatesRoute.delete('/:id', c => handle(c, async actor => {
  await withdrawCandidate(actor, idOf(c));
  return c.json({ success: true });
}));
