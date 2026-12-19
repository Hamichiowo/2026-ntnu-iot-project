import { decryptSecret } from '../../lib/secret-storage';
import { claimPushJob, enqueueDryNotices, finishPushJob, submitAuthorizedPush } from '../../db/repositories/notifications.repo';
import { FcmError, pushConfigured, preparePush } from './fcm';
import { notificationText } from './messages';
let busy = false;
let timer: ReturnType<typeof setInterval> | undefined;
// Submission is at-least-once: an HTTP timeout or post-submit DB failure may retry an
// FCM-accepted message. Keep event_id stable; Android's bounded dedup cache mitigates
// duplicate display but cannot guarantee exactly-once delivery or recall accepted messages.
export async function dispatchNotificationsOnce(): Promise<void> {
  if (busy || !pushConfigured()) return;
  busy = true;
  try {
    await enqueueDryNotices();
    for (let count = 0; count < 20; count++) {
      const job = await claimPushJob();
      if (!job) break;
      try {
        const token = decryptSecret(job.token_encrypted, 'FCM_TOKEN_ENCRYPTION_KEY', `fcm-device:${job.installation_id}:user:${job.user_id}`);
        const submit = await preparePush();
        const submitted = await submitAuthorizedPush(job, () => submit(token, {
          kind: job.kind,
          event_id: job.id,
          user_id: String(job.user_id),
          device_id: job.device_id,
          path: job.kind === 'dry' ? '/clothes' : job.target_path,
          body: job.message_text ?? notificationText(job.kind, job.weather_verdict),
          ...(job.kind === 'weather' ? { weather_verdict: job.weather_verdict } : {}),
        }, job.kind));
        if (!submitted) await finishPushJob(job, {retry:false, reason:'AUTHORIZATION_CHANGED', unregister:false});
      } catch (error) {
        const failure = error instanceof FcmError ? error : new FcmError(503, 'DELIVERY_UNAVAILABLE');
        await finishPushJob(job, {
          retry: failure.status === 429 || failure.status >= 500,
          reason: failure.reason,
          unregister: failure.reason === 'UNREGISTERED',
        });
      }
    }
  } finally {
    busy = false;
  }
}
export function startNotificationDispatcher() {
  if (timer || !pushConfigured()) return;
  const run = () => void dispatchNotificationsOnce().catch(()=>console.warn('[Notifications] Delivery service unavailable'));
  timer=setInterval(run,30000);timer.unref();run();
}
