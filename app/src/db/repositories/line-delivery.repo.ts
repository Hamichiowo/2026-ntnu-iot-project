import { requireSql } from '../client';

export type LineWeatherVerdict = 'suitable' | 'unsuitable' | null;
export async function recordLineWeather(verdict: LineWeatherVerdict, day: string) {
  const sql = requireSql();
  await sql`INSERT INTO line_notification_weather(id,verdict,evaluated_at) VALUES(1,${verdict},clock_timestamp())
    ON CONFLICT(id) DO UPDATE SET verdict=EXCLUDED.verdict,evaluated_at=EXCLUDED.evaluated_at`;
  if (!verdict) return;
  await sql`INSERT INTO line_notification_outbox(connection_id,kind,event_key,expires_at)
    SELECT c.id,${verdict},${verdict+':'+day},clock_timestamp()+interval '15 minutes'
    FROM user_line_connections c JOIN users u ON u.id=c.user_id
    WHERE c.enabled AND c.weather_enabled AND c.recipient_id IS NOT NULL AND NOT u.disabled
    ON CONFLICT(connection_id,event_key) DO NOTHING`;
}
export async function enqueueLineDry() {
  await requireSql()`INSERT INTO line_notification_outbox(connection_id,kind,event_key,expires_at)
    SELECT l.id,'dry','dry:'||s.id::text,n.created_at+interval '2 hours'
    FROM drying_notices n JOIN drying_sessions s ON s.id=n.session_id AND s.clip_id=n.clip_id
    JOIN clips c ON c.id=s.clip_id JOIN notification_clip_owners o ON o.clip_id=c.id
    JOIN user_line_connections l ON l.user_id=o.user_id JOIN users u ON u.id=l.user_id
    WHERE n.kind='stage2' AND NOT c.is_demo AND c.removed_at IS NULL AND NOT s.is_demo
      AND s.ended_at IS NULL AND o.assigned_at<=s.started_at AND n.created_at>clock_timestamp()-interval '2 hours'
      AND n.created_at>=l.bound_at AND n.created_at>=l.enabled_since
      AND l.enabled AND l.dry_enabled AND l.recipient_id IS NOT NULL AND NOT u.disabled
    ON CONFLICT(connection_id,event_key) DO NOTHING`;
}
export type LineSubmission = {
  userId: number; encryptedToken: Uint8Array; recipient: string; retryKey: string; kind: string; label: string | null; messageText?: string | null;
};
export type LineResult = { accepted: boolean; retry: boolean; reason: string; disable?: boolean };

// Send under a bounded transaction: preference changes, rebinding and credential replacement
// cannot commit ahead of an in-progress submission. LINE-accepted messages cannot be recalled.
export async function submitNextLine(submit: (job: LineSubmission) => Promise<LineResult>): Promise<boolean> {
  const sql = requireSql();
  const candidates = await sql`SELECT o.id,l.user_id,l.id AS connection_id FROM line_notification_outbox o
    JOIN user_line_connections l ON l.id=o.connection_id
    WHERE o.status='pending' AND o.available_at<=clock_timestamp() ORDER BY o.created_at LIMIT 1`;
  if (!candidates.length) return false;
  const candidate = candidates[0];
  return sql.begin(async (tx: typeof sql) => {
    await tx`SET LOCAL lock_timeout='5s'`;
    const users = await tx`SELECT id FROM users WHERE id=${candidate.user_id} AND NOT disabled FOR SHARE`;
    const tokens = await tx`SELECT token_encrypted FROM line_shared_bot WHERE singleton=1 AND webhook_verified_at IS NOT NULL FOR SHARE`;
    const connections = await tx`SELECT * FROM user_line_connections WHERE id=${candidate.connection_id}::uuid FOR UPDATE`;
    if (!connections.length) return true;
    const connection = connections[0];
    // Read without locking first; lock the outbox only after the clip/owner locks.
    const jobs = await tx`SELECT * FROM line_notification_outbox WHERE id=${candidate.id}::uuid AND status='pending'`;
    if (!jobs.length) return true;
    const job = jobs[0];
    let authorized = users.length === 1 && tokens.length === 1 && connection.enabled && !!connection.recipient_id;
    let label: string | null = null;
    if (job.kind === 'dry') {
      const owned = await tx`SELECT c.name AS clip_name,g.name AS garment_name FROM drying_sessions s
        JOIN clips c ON c.id=s.clip_id JOIN notification_clip_owners o ON o.clip_id=c.id
        LEFT JOIN garments g ON g.id=s.garment_id
        WHERE 'dry:'||s.id::text=${job.event_key} AND o.user_id=${candidate.user_id} AND o.assigned_at<=s.started_at
          AND c.removed_at IS NULL AND NOT c.is_demo AND NOT s.is_demo AND s.ended_at IS NULL
        FOR SHARE OF s,c,o`;
      authorized = authorized && connection.dry_enabled && owned.length === 1;
      if (owned.length) label = `${owned[0].clip_name}：${owned[0].garment_name ?? '未指定衣物'}`;
    } else if (job.kind !== 'test') {
      const weather = await tx`SELECT id FROM line_notification_weather WHERE id=1 AND verdict=${job.kind}
        AND evaluated_at>clock_timestamp()-interval '10 minutes' FOR SHARE`;
      authorized = authorized && connection.weather_enabled && weather.length === 1;
    }
    const locked = await tx`SELECT id FROM line_notification_outbox WHERE id=${job.id}::uuid AND status='pending'
      AND available_at<=clock_timestamp() FOR UPDATE SKIP LOCKED`;
    if (!locked.length) return true;
    const live = await tx`SELECT id FROM line_notification_outbox WHERE id=${job.id}::uuid
      AND expires_at>clock_timestamp() AND created_at>=${connection.enabled_since} AND attempts<5`;
    if (!authorized || !live.length) {
      await tx`UPDATE line_notification_outbox SET status='cancelled' WHERE id=${job.id}::uuid`;
      return true;
    }
    let result: LineResult;
    try {
      result = await submit({ userId: candidate.user_id, encryptedToken: tokens[0].token_encrypted,
        recipient: connection.recipient_id, retryKey: job.id, kind: job.kind, label, messageText: job.message_text });
    } catch { result = { accepted: false, retry: true, reason: 'UNAVAILABLE' }; }
    const status = result.accepted ? 'sent' : result.retry && job.attempts<4 ? 'pending' : 'failed';
    const reason = /^[A-Z0-9_]{1,64}$/.test(result.reason) ? result.reason : 'UNAVAILABLE';
    await tx`UPDATE line_notification_outbox SET status=${status},attempts=attempts+1,
      sent_at=CASE WHEN ${result.accepted} THEN clock_timestamp() ELSE NULL END,last_error=${result.accepted ? null : reason},
      available_at=clock_timestamp()+interval '60 seconds' WHERE id=${job.id}::uuid`;
    await tx`UPDATE user_line_connections SET last_error=${result.accepted ? null : reason},
      enabled=CASE WHEN ${!!result.disable} THEN false ELSE enabled END WHERE id=${connection.id}::uuid`;
    return true;
  });
}
