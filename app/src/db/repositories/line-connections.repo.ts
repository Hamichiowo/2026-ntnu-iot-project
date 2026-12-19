import { requireSql } from '../client';
import { HttpError } from '../../lib/errors';

export async function lineConnectionMetadata(userId: number) {
  const rows = await requireSql()`SELECT c.id,b.bot_name,b.basic_id,c.recipient_id IS NOT NULL AS bound,c.bound_at,
    b.webhook_verified_at,COALESCE(c.enabled,false) AS enabled,COALESCE(c.dry_enabled,true) AS dry_enabled,
    COALESCE(c.weather_enabled,true) AS weather_enabled,c.last_error
    FROM line_shared_bot b LEFT JOIN user_line_connections c ON c.user_id=${userId} WHERE b.singleton=1`;
  return rows[0] ?? null;
}
export async function issueLineBinding(userId: number, hash: string) {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    const users = await tx`SELECT id FROM users WHERE id=${userId} AND NOT disabled FOR SHARE`;
    const bots = await tx`SELECT * FROM line_shared_bot WHERE singleton=1 AND webhook_verified_at IS NOT NULL FOR SHARE`;
    if (!users.length || !bots.length) throw new HttpError(409, '請管理員先設定並驗證共用 LINE Bot');
    const bot=bots[0];
    await tx`INSERT INTO user_line_connections(user_id,bot_id,bot_name,secret_encrypted)
      VALUES(${userId},${bot.bot_id},${bot.bot_name},${Buffer.alloc(0)}) ON CONFLICT(user_id) DO NOTHING`;
    const rows = await tx`UPDATE user_line_connections SET binding_hash=${hash},
      binding_expires_at=clock_timestamp()+interval '10 minutes',binding_issued_at=clock_timestamp()
      WHERE user_id=${userId} AND (binding_issued_at IS NULL OR binding_issued_at<clock_timestamp()-interval '30 seconds')
      RETURNING binding_expires_at`;
    if (!rows.length) throw new HttpError(409, '請等候 30 秒後再產生綁定碼');
    return rows[0].binding_expires_at;
  });
}
export async function lineWebhookConnection(id: string) {
  const rows = await requireSql()`SELECT * FROM line_shared_bot WHERE id=${id}::uuid`;
  return rows[0] ?? null;
}
export async function verifyLineConnection(id: string) {
  const sql=requireSql();
  await sql.begin(async (tx: typeof sql) => {
    const bots=await tx`UPDATE line_shared_bot SET webhook_verified_at=clock_timestamp() WHERE id=${id}::uuid RETURNING id`;
    if (bots.length) await tx`UPDATE user_line_connections SET webhook_verified_at=clock_timestamp()`;
  });
}
export async function bindLineRecipient(botId: string, hash: string, recipient: string) {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    const candidates=await tx`SELECT user_id FROM user_line_connections WHERE binding_hash=${hash}`;
    if (!candidates.length) return false;
    const users=await tx`SELECT id FROM users WHERE id=${candidates[0].user_id} AND NOT disabled FOR SHARE`;
    // Serialize recipient binding and shared credential changes under this singleton.
    const bots=await tx`SELECT id FROM line_shared_bot WHERE id=${botId}::uuid AND webhook_verified_at IS NOT NULL FOR UPDATE`;
    if (!users.length || !bots.length) return false;
    const duplicate=await tx`SELECT id FROM user_line_connections WHERE recipient_id=${recipient} AND user_id<>${users[0].id}`;
    if (duplicate.length) return false;
    const rows = await tx`UPDATE user_line_connections SET recipient_id=${recipient},bound_at=clock_timestamp(),
      binding_hash=NULL,binding_expires_at=NULL,enabled=true,enabled_since=clock_timestamp(),last_error=NULL,
      webhook_verified_at=clock_timestamp()
      WHERE user_id=${users[0].id} AND binding_hash=${hash} AND binding_expires_at>clock_timestamp() RETURNING id`;
    if (!rows.length) return false;
    await tx`UPDATE line_notification_outbox SET status='cancelled' WHERE connection_id=${rows[0].id}::uuid AND status='pending'`;
    return true;
  });
}
export async function unbindLineRecipient(botId: string, recipient: string) {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    const bots=await tx`SELECT id FROM line_shared_bot WHERE id=${botId}::uuid FOR SHARE`;
    if (!bots.length) return;
    const rows = await tx`UPDATE user_line_connections SET recipient_id=NULL,bound_at=NULL,enabled=false,
      binding_hash=NULL,binding_expires_at=NULL WHERE recipient_id=${recipient} RETURNING id`;
    for (const row of rows) await tx`UPDATE line_notification_outbox SET status='cancelled'
      WHERE connection_id=${row.id}::uuid AND status='pending'`;
  });
}
export async function setLinePreferences(userId: number, enabled: boolean, dry: boolean, weather: boolean) {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    const rows = await tx`SELECT id,recipient_id,enabled FROM user_line_connections WHERE user_id=${userId} FOR UPDATE`;
    if (!rows.length || (enabled && !rows[0].recipient_id)) throw new HttpError(409, '請先綁定 LINE 收件人');
    await tx`UPDATE user_line_connections SET enabled=${enabled},dry_enabled=${dry},weather_enabled=${weather},
      enabled_since=CASE WHEN enabled=false AND ${enabled} THEN clock_timestamp() ELSE enabled_since END WHERE user_id=${userId}`;
    await tx`UPDATE line_notification_outbox SET status='cancelled' WHERE connection_id=${rows[0].id}::uuid
      AND status='pending' AND (NOT ${enabled} OR (kind='dry' AND NOT ${dry}) OR (kind IN ('suitable','unsuitable') AND NOT ${weather}))`;
  });
}
export async function disconnectLine(userId: number) {
  await requireSql()`DELETE FROM user_line_connections WHERE user_id=${userId}`;
}
export async function enqueueLineTest(userId: number) {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    const bots=await tx`SELECT id FROM line_shared_bot WHERE singleton=1 AND webhook_verified_at IS NOT NULL FOR SHARE`;
    if (!bots.length) throw new HttpError(409, '共用 LINE Bot 尚未驗證');
    const rows = await tx`SELECT id FROM user_line_connections WHERE user_id=${userId} AND enabled AND recipient_id IS NOT NULL FOR UPDATE`;
    if (!rows.length) throw new HttpError(409, '請先綁定並啟用 LINE 通知');
    const recent = await tx`SELECT id FROM auth_audit_log WHERE user_id=${userId}
      AND event='line_test_queued' AND created_at>clock_timestamp()-interval '1 minute'`;
    if (recent.length >= 3) throw new HttpError(409, '測試通知過於頻繁');
    await tx`INSERT INTO line_notification_outbox(connection_id,kind,event_key,expires_at)
      VALUES(${rows[0].id}::uuid,'test',${'test:'+crypto.randomUUID()},clock_timestamp()+interval '5 minutes')`;
    await tx`INSERT INTO auth_audit_log(user_id,event) VALUES(${userId},'line_test_queued')`;
  });
}
