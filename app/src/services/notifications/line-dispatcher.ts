import { enqueueLineDry, submitNextLine, type LineSubmission, type LineResult } from '../../db/repositories/line-delivery.repo';
import { decryptSharedLineToken } from '../integrations/line-account.service';
import { secretKeyConfigured } from '../../lib/secret-storage';
import { notificationText } from './messages';

export function lineNotificationText(job: Pick<LineSubmission, 'kind' | 'label' | 'messageText'>) {
  return job.messageText ?? notificationText(job.kind);
}
export async function sendLineNotification(job: LineSubmission): Promise<LineResult> {
  const token = decryptSharedLineToken(job.encryptedToken);
  try {
    const response = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST', headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': job.retryKey,
      },
      body: JSON.stringify({ to: job.recipient, messages: [{ type: 'text', text: lineNotificationText(job) }] }),
      signal: AbortSignal.timeout(5000),
    });
    const accepted = response.ok || (response.status === 409 && !!response.headers.get('x-line-accepted-request-id'));
    await response.body?.cancel();
    return { accepted, retry: response.status === 429 || response.status >= 500,
      reason: accepted ? 'ACCEPTED' : `HTTP_${response.status}`, disable: response.status === 401 || response.status === 403 };
  } catch { return { accepted: false, retry: true, reason: 'UNAVAILABLE' }; }
}
let busy = false;
let timer: ReturnType<typeof setInterval> | undefined;
export async function dispatchLineOnce() {
  if (busy || !secretKeyConfigured('LINE_BOT_TOKEN_ENCRYPTION_KEY')) return;
  busy = true;
  try {
    await enqueueLineDry();
    for (let i=0; i<20; i++) if (!await submitNextLine(sendLineNotification)) break;
  } finally { busy = false; }
}
export function startLineDispatcher() {
  if (timer || !secretKeyConfigured('LINE_BOT_TOKEN_ENCRYPTION_KEY')) return;
  const run = () => void dispatchLineOnce().catch(() => console.warn('[LINE] Delivery service unavailable'));
  timer = setInterval(run, 30000); timer.unref(); run();
}
