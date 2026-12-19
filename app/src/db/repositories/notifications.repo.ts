import { requireSql } from '../client';
import { HttpError } from '../../lib/errors';
export interface PushPreferences { enabled: boolean; dry_enabled: boolean; weather_enabled: boolean }
export async function notificationSettings(userId: number) {
  const sql = requireSql();
  const rows = await sql`SELECT enabled,dry_enabled,weather_enabled FROM app_notification_preferences WHERE user_id=${userId}`;
  const devices = await sql`SELECT id,enabled,updated_at FROM app_notification_devices WHERE user_id=${userId} ORDER BY updated_at DESC`;
  return { preferences: rows[0] ?? { enabled: false, dry_enabled: true, weather_enabled: true }, devices };
}
export async function saveNotificationPreferences(userId: number, value: PushPreferences) {
  await requireSql()`INSERT INTO app_notification_preferences (user_id,enabled,dry_enabled,weather_enabled)
    VALUES (${userId},${value.enabled},${value.dry_enabled},${value.weather_enabled})
    ON CONFLICT (user_id) DO UPDATE SET enabled=EXCLUDED.enabled,dry_enabled=EXCLUDED.dry_enabled,
      weather_enabled=EXCLUDED.weather_enabled,updated_at=now()`;
  if (!value.enabled) await requireSql()`UPDATE app_notification_outbox SET status='cancelled' WHERE user_id=${userId} AND status='pending'`;
  return notificationSettings(userId);
}
export async function registerPushDevice(userId: number, sessionId: string, installationId: string, tokenHash: string, encrypted: Buffer) {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    // Serialize both unique identities before locking account/session/device rows.
    await tx`SELECT pg_advisory_xact_lock(834912,1)`;
        for (const key of [`push-installation:${installationId}`,`push-token:${tokenHash}`].sort()) {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        }
    const users = await tx`SELECT id,password_changed_at FROM users WHERE id=${userId} AND NOT disabled FOR UPDATE`;
        if (!users.length) throw new HttpError(409, '登入已變更，請重新登入後開啟通知');
    const sessions = await tx`SELECT id FROM auth_sessions WHERE id=${sessionId}::uuid AND user_id=${userId}
      AND revoked_at IS NULL AND expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp()
      AND created_at>=${users[0].password_changed_at} FOR UPDATE`;
    if (!users.length || !sessions.length) throw new HttpError(409, '登入已變更，請重新登入後開啟通知');
    const existing = await tx`SELECT id,user_id,session_id,token_hash,enabled FROM app_notification_devices
      WHERE installation_id=${installationId}::uuid FOR UPDATE`;
    const device = existing[0];
    if (device?.enabled && device.user_id===userId && device.session_id===sessionId && device.token_hash===tokenHash) {
      return {device_id:device.id,user_id:userId};
    }
    const own = await tx`SELECT count(*)::int AS count FROM app_notification_devices
      WHERE user_id=${userId} AND installation_id<>${installationId}::uuid AND token_hash<>${tokenHash}`;
    if (own[0].count>=10) throw new HttpError(409, '每個帳號最多登記 10 個通知裝置，請先移除舊裝置');
    // Changed authentication/token state creates a new device generation. Cascading deletion
    // removes old jobs, so re-enabling the same installation cannot revive old authorization.
    await tx`DELETE FROM app_notification_devices
      WHERE installation_id=${installationId}::uuid OR token_hash=${tokenHash}`;
    const rows = await tx`INSERT INTO app_notification_devices (user_id,session_id,installation_id,token_hash,token_encrypted)
      VALUES (${userId},${sessionId}::uuid,${installationId}::uuid,${tokenHash},${encrypted}) RETURNING id`;
    await tx`INSERT INTO app_notification_preferences(user_id) VALUES(${userId}) ON CONFLICT DO NOTHING`;
    return {device_id:rows[0].id,user_id:userId};
  });
}
export async function removePushDevice(userId: number, id: string): Promise<void> {
  await requireSql()`DELETE FROM app_notification_devices WHERE user_id=${userId} AND id=${id}::uuid`;
}

export async function listClipNotificationOwners(userId: number, administrator: boolean) {
  return requireSql()`SELECT c.id AS clip_id,c.name,owner.user_id,owner.assigned_at
    FROM clips c LEFT JOIN notification_clip_owners owner ON owner.clip_id=c.id
    WHERE NOT c.is_demo AND c.removed_at IS NULL AND (${administrator} OR owner.user_id=${userId}) ORDER BY c.name,c.id`;
}

// Claim approval is an administrator operation, never inferred from knowing a clip UUID.
export async function setClipNotificationOwner(actorId: number, clipId: string, userId: number | null) {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    await tx`SELECT id FROM users WHERE id=${actorId} OR id=${userId} ORDER BY id FOR UPDATE`;
        const administrators = await tx`SELECT id FROM users
          WHERE id=${actorId} AND role='administrator' AND NOT disabled`;
    if (!administrators.length) throw new HttpError(409, '管理員權限已變更，請重新登入');
    const clips = await tx`SELECT id FROM clips WHERE id=${clipId}::uuid AND NOT is_demo AND removed_at IS NULL FOR UPDATE`;
    if (!clips.length) throw new HttpError(404, '找不到可設定通知歸屬的實體衣夾');
    const previous = await tx`SELECT user_id FROM notification_clip_owners WHERE clip_id=${clipId}::uuid`;
    if (userId !== null) {
      const users = await tx`SELECT id FROM users WHERE id=${userId} AND NOT disabled FOR SHARE`;
      if (!users.length) throw new HttpError(404, '找不到可接收通知的帳號');
      if (previous[0]?.user_id === userId) return;
      await tx`INSERT INTO notification_clip_owners (clip_id,user_id) VALUES (${clipId}::uuid,${userId})
        ON CONFLICT (clip_id) DO UPDATE SET user_id=EXCLUDED.user_id,assigned_at=now()`;
    } else {
      await tx`DELETE FROM notification_clip_owners WHERE clip_id=${clipId}::uuid`;
    }
    await tx`UPDATE app_notification_outbox o SET status='cancelled',lease_until=NULL
      WHERE o.kind='dry' AND o.status IN ('pending','sending') AND EXISTS (
        SELECT 1 FROM drying_sessions s WHERE s.clip_id=${clipId}::uuid AND 'dry:'||s.id::text=o.event_key
      )`;
    await tx`INSERT INTO auth_audit_log (user_id,event,detail)
      VALUES (${actorId},'notification_clip_owner_changed',${JSON.stringify({clip_id:clipId,user_id:userId})})`;
  });
}
export async function enqueueTest(userId: number, id: string): Promise<void> {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    const users = await tx`SELECT id FROM users WHERE id=${userId} AND NOT disabled FOR UPDATE`;
    if (!users.length) throw new HttpError(404,'找不到可接收通知的帳號');
    // Audit survives device removal, so rotating a registration cannot reset this quota.
    const recent = await tx`SELECT count(*)::int AS count FROM auth_audit_log WHERE user_id=${userId}
      AND event='push_test_queued' AND created_at>clock_timestamp()-interval '1 minute'`;
    if (recent[0].count>=3) throw new HttpError(409,'測試通知過於頻繁，請稍後重試');
    const rows = await tx`INSERT INTO app_notification_outbox (user_id,device_id,kind,event_key,target_path,expires_at)
      SELECT d.user_id,d.id,'test',${'test:'+crypto.randomUUID()},'/',clock_timestamp()+interval '5 minutes'
      FROM app_notification_devices d JOIN auth_sessions a ON a.id=d.session_id AND a.user_id=d.user_id
      WHERE d.user_id=${userId} AND d.id=${id}::uuid AND d.enabled AND a.revoked_at IS NULL
        AND a.expires_at>clock_timestamp() AND a.absolute_expires_at>clock_timestamp() RETURNING id`;
    if (!rows.length) throw new HttpError(404,'找不到已啟用的本人通知裝置');
    await tx`INSERT INTO auth_audit_log(user_id,event,created_at) VALUES (${userId},'push_test_queued',clock_timestamp())`;
  });
}
export async function enqueueDryNotices(): Promise<void> {
  await requireSql()`INSERT INTO app_notification_outbox (user_id,device_id,kind,event_key,target_path,expires_at)
    SELECT d.user_id,d.id,'dry','dry:'||n.session_id::text,'/sessions/'||n.session_id::text,n.created_at+interval '2 hours'
    FROM drying_notices n JOIN drying_sessions s ON s.id=n.session_id JOIN clips c ON c.id=n.clip_id
    JOIN notification_clip_owners owner ON owner.clip_id=s.clip_id AND owner.assigned_at<=s.started_at
    JOIN app_notification_devices d ON d.user_id=owner.user_id
    JOIN users u ON u.id=d.user_id
    JOIN auth_sessions a ON a.id=d.session_id AND a.user_id=d.user_id
    JOIN app_notification_preferences p ON p.user_id=d.user_id
    WHERE n.kind='stage2' AND n.clip_id=s.clip_id AND NOT c.is_demo AND NOT s.is_demo AND c.removed_at IS NULL
      AND s.ended_at IS NULL AND n.created_at>now()-interval '2 hours'
      AND a.revoked_at IS NULL AND a.expires_at>now() AND a.absolute_expires_at>now()
      AND n.created_at>=d.enabled_since AND d.enabled AND NOT u.disabled AND p.enabled AND p.dry_enabled
    ON CONFLICT (device_id,event_key) DO NOTHING`;
}
export async function recordSuitableWeather(eligible: boolean, day: string): Promise<void> {
  return recordAppWeather(eligible ? 'suitable' : null, day);
}
export async function recordAppWeather(verdict: 'suitable' | 'unsuitable' | null, day: string): Promise<void> {
  const sql = requireSql();
  await sql`INSERT INTO app_notification_weather(id,eligible,verdict,evaluated_at) VALUES(1,${verdict==='suitable'},${verdict},now())
    ON CONFLICT(id) DO UPDATE SET eligible=EXCLUDED.eligible,verdict=EXCLUDED.verdict,evaluated_at=EXCLUDED.evaluated_at`;
  if (!verdict) return;
  await sql`INSERT INTO app_notification_outbox (user_id,device_id,kind,event_key,target_path,expires_at,weather_verdict)
    SELECT d.user_id,d.id,'weather',${'weather:'+verdict+':'+day},'/weather',now()+interval '15 minutes',${verdict}
    FROM app_notification_devices d JOIN users u ON u.id=d.user_id JOIN app_notification_preferences p ON p.user_id=d.user_id
    WHERE d.enabled AND NOT u.disabled AND p.enabled AND p.weather_enabled
    ON CONFLICT(device_id,event_key) DO NOTHING`;
}
export interface PushJob { id: string; user_id: number; device_id: string; installation_id: string; kind: string; target_path: string; token_encrypted: Uint8Array; attempts: number; weather_verdict: 'suitable'|'unsuitable'; message_text: string | null }
export async function claimPushJob(): Promise<PushJob | null> {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    await tx`WITH expired AS (
          SELECT id FROM app_notification_outbox WHERE status='sending' AND lease_until<clock_timestamp()
            AND expires_at>clock_timestamp() AND attempts<5 ORDER BY lease_until LIMIT 100 FOR UPDATE SKIP LOCKED
        ) UPDATE app_notification_outbox o SET status='pending',lease_until=NULL FROM expired WHERE o.id=expired.id`;
    await tx`WITH expired AS (
          SELECT id FROM app_notification_outbox WHERE status='sending' AND lease_until<clock_timestamp()
            AND attempts>=5 ORDER BY lease_until LIMIT 100 FOR UPDATE SKIP LOCKED
        ) UPDATE app_notification_outbox o SET status='failed',lease_until=NULL,last_error='ATTEMPTS_EXHAUSTED'
          FROM expired WHERE o.id=expired.id`;
    await tx`WITH expired AS (
          SELECT id FROM app_notification_outbox WHERE status IN ('pending','sending') AND expires_at<=clock_timestamp()
          ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
        ) UPDATE app_notification_outbox o SET status='cancelled',lease_until=NULL FROM expired WHERE o.id=expired.id`;
    const rows = await tx`SELECT o.id,o.user_id,o.device_id,o.kind,o.target_path,o.attempts,o.weather_verdict,o.message_text,d.installation_id,d.token_encrypted
      FROM app_notification_outbox o JOIN app_notification_devices d ON d.id=o.device_id AND d.user_id=o.user_id
      JOIN users u ON u.id=o.user_id
      JOIN auth_sessions a ON a.id=d.session_id AND a.user_id=d.user_id
      LEFT JOIN app_notification_preferences p ON p.user_id=o.user_id
      WHERE o.status='pending' AND o.available_at<=now() AND o.expires_at>now() AND o.attempts<5
        AND d.enabled AND NOT u.disabled
        AND a.revoked_at IS NULL AND a.expires_at>now() AND a.absolute_expires_at>now()
        AND (o.kind='test' OR (p.enabled AND (
          (o.kind='dry' AND p.dry_enabled AND EXISTS (
            SELECT 1 FROM drying_sessions s JOIN notification_clip_owners owner ON owner.clip_id=s.clip_id
            JOIN clips c ON c.id=s.clip_id
            WHERE 'dry:'||s.id::text=o.event_key AND owner.user_id=o.user_id
              AND owner.assigned_at<=s.started_at AND s.ended_at IS NULL AND NOT s.is_demo AND NOT c.is_demo AND c.removed_at IS NULL
          )) OR (o.kind='weather' AND p.weather_enabled AND EXISTS (
            SELECT 1 FROM app_notification_weather w WHERE w.id=1 AND w.verdict=o.weather_verdict AND w.evaluated_at>now()-interval '10 minutes'
          )))))
      ORDER BY o.created_at LIMIT 1 FOR UPDATE OF o SKIP LOCKED`;
    if (!rows.length) return null;
    await tx`UPDATE app_notification_outbox SET status='sending',attempts=attempts+1,lease_until=now()+interval '1 minute' WHERE id=${rows[0].id}::uuid`;
    return { ...rows[0], attempts: rows[0].attempts+1 } as PushJob;
  });
}
export async function finishPushJob(job: PushJob, failure?: { retry: boolean; reason: string; unregister: boolean }) {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    if (!failure) {
      await tx`UPDATE app_notification_outbox SET status='sent',sent_at=now(),lease_until=NULL,last_error=NULL
        WHERE id=${job.id}::uuid AND status='sending' AND attempts=${job.attempts}`;
      return;
    }
    if (failure.unregister) {
          await tx`SELECT id FROM app_notification_devices WHERE id=${job.device_id}::uuid
            AND user_id=${job.user_id} AND installation_id=${job.installation_id}::uuid
            AND token_encrypted=${Buffer.from(job.token_encrypted)} FOR UPDATE`;
        }
        const state = failure.retry && job.attempts<5 ? 'pending' : 'failed';
    const reason = /^[A-Z0-9_]{1,64}$/.test(failure.reason) ? failure.reason : 'DELIVERY_UNAVAILABLE';
    const rows = await tx`UPDATE app_notification_outbox SET status=${state},lease_until=NULL,last_error=${reason},
      available_at=now()+(${Math.min(900,30*2**job.attempts)}*interval '1 second')
      WHERE id=${job.id}::uuid AND status='sending' AND attempts=${job.attempts} RETURNING id`;
    if (rows.length && failure.unregister) {
      await tx`UPDATE app_notification_devices SET enabled=false,updated_at=now()
        WHERE id=${job.device_id}::uuid AND user_id=${job.user_id}
          AND installation_id=${job.installation_id}::uuid AND token_encrypted=${Buffer.from(job.token_encrypted)}`;
    }
  });
}

// OAuth must be prepared before entering this boundary. The callback performs only the
// bounded provider submission; locks prevent authorization mutations committing first.
export async function submitAuthorizedPush(job: PushJob, submit: () => Promise<void>): Promise<boolean> {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    await tx`SET LOCAL lock_timeout = '5s'`;
        const users = await tx`SELECT id,password_changed_at FROM users WHERE id=${job.user_id} AND NOT disabled FOR SHARE`;
    if (!users.length) return false;
    const binding = await tx`SELECT session_id FROM app_notification_devices WHERE id=${job.device_id}::uuid AND user_id=${job.user_id}`;
    if (!binding[0]?.session_id) return false;
    const sessions = await tx`SELECT id FROM auth_sessions WHERE id=${binding[0].session_id}::uuid
      AND user_id=${job.user_id} AND revoked_at IS NULL AND expires_at>clock_timestamp()
      AND absolute_expires_at>clock_timestamp() AND created_at>=${users[0].password_changed_at} FOR SHARE`;
    if (!sessions.length) return false;
    if (job.kind === 'dry') {
      const ownership = await tx`SELECT s.id FROM drying_sessions s
        JOIN clips c ON c.id=s.clip_id JOIN notification_clip_owners owner ON owner.clip_id=c.id
        WHERE 'dry:'||s.id::text=(SELECT event_key FROM app_notification_outbox WHERE id=${job.id}::uuid)
          AND owner.user_id=${job.user_id} AND owner.assigned_at<=s.started_at
          AND s.ended_at IS NULL AND NOT s.is_demo AND NOT c.is_demo AND c.removed_at IS NULL FOR SHARE OF s,c,owner`;
      if (!ownership.length) return false;
    }
    const devices = await tx`SELECT id FROM app_notification_devices WHERE id=${job.device_id}::uuid
      AND user_id=${job.user_id} AND session_id=${binding[0].session_id}::uuid AND enabled
      AND installation_id=${job.installation_id}::uuid AND token_encrypted=${Buffer.from(job.token_encrypted)} FOR SHARE`;
    if (!devices.length) return false;
    if (job.kind !== 'test') {
      const preferences = await tx`SELECT user_id FROM app_notification_preferences WHERE user_id=${job.user_id}
        AND enabled AND ((${job.kind}='dry' AND dry_enabled) OR (${job.kind}='weather' AND weather_enabled)) FOR SHARE`;
      if (!preferences.length) return false;
    }
    if (job.kind === 'weather') {
      const weather = await tx`SELECT id FROM app_notification_weather WHERE id=1 AND verdict=${job.weather_verdict}
        AND evaluated_at>clock_timestamp()-interval '10 minutes' FOR SHARE`;
      if (!weather.length) return false;
    }
    const claimed = await tx`SELECT id FROM app_notification_outbox WHERE id=${job.id}::uuid
      AND user_id=${job.user_id} AND device_id=${job.device_id}::uuid AND kind=${job.kind}
      AND target_path=${job.target_path} AND status='sending' AND attempts=${job.attempts}
      AND weather_verdict=${job.weather_verdict}
      AND message_text IS NOT DISTINCT FROM ${job.message_text}
      AND lease_until>clock_timestamp() AND expires_at>clock_timestamp() FOR UPDATE`;
    if (!claimed.length) return false;
    // All contested locks have been acquired; do not use the transaction's old now().
    const live = await tx`SELECT a.id FROM auth_sessions a JOIN app_notification_outbox o ON o.id=${job.id}::uuid
          WHERE a.id=${binding[0].session_id}::uuid AND a.expires_at>clock_timestamp() AND a.absolute_expires_at>clock_timestamp()
            AND o.lease_until>clock_timestamp() AND o.expires_at>clock_timestamp()
            AND (${job.kind}<>'weather' OR EXISTS (SELECT 1 FROM app_notification_weather w WHERE w.id=1
              AND w.verdict=${job.weather_verdict} AND w.evaluated_at>clock_timestamp()-interval '10 minutes'))`;
    if (!live.length) return false;
    await submit();
    await tx`UPDATE app_notification_outbox SET status='sent',sent_at=clock_timestamp(),lease_until=NULL,last_error=NULL
      WHERE id=${job.id}::uuid AND status='sending' AND attempts=${job.attempts}`;
    return true;
  });
}
