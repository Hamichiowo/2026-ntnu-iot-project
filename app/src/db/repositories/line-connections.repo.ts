import { requireSql } from '../client';
import { HttpError, mapConstraint } from '../../lib/errors';

export async function lineConnectionMetadata(userId: number) {
  const rows = await requireSql()`SELECT id,bot_name,recipient_id IS NOT NULL AS bound,bound_at,
    webhook_verified_at,enabled,dry_enabled,weather_enabled,last_error FROM user_line_connections WHERE user_id=${userId}`;
  return rows[0] ?? null;
}
export async function lineAccountToken(userId: number) {
  const rows = await requireSql()`SELECT token_encrypted FROM user_line_bot_tokens WHERE user_id=${userId}`;
  if (!rows.length) throw new HttpError(409, '請先儲存這個帳號的 LINE Token');
  return Buffer.from(rows[0].token_encrypted);
}
export async function saveLineConnection(userId: number, expectedToken: Buffer, botId: string, botName: string, encryptedSecret: Buffer) {
  const sql = requireSql();
  try {
    return await sql.begin(async (tx: typeof sql) => {
      const token = await tx`SELECT user_id FROM user_line_bot_tokens WHERE user_id=${userId} AND token_encrypted=${expectedToken} FOR UPDATE`;
      if (!token.length) throw new HttpError(409, 'Token 已變更，請重新設定');
      await tx`DELETE FROM user_line_connections WHERE user_id=${userId}`;
      const rows = await tx`INSERT INTO user_line_connections(user_id,bot_id,bot_name,secret_encrypted)
        VALUES(${userId},${botId},${botName},${encryptedSecret}) RETURNING id`;
      return String(rows[0].id);
    });
  } catch (error) { mapConstraint(error, '這個 LINE Bot 已由其他帳號設定；每個帳號需使用自己的 Bot'); }
}
export async function issueLineBinding(userId: number, hash: string) {
  const rows = await requireSql()`UPDATE user_line_connections SET binding_hash=${hash},
    binding_expires_at=clock_timestamp()+interval '10 minutes',binding_issued_at=clock_timestamp()
    WHERE user_id=${userId} AND webhook_verified_at IS NOT NULL
      AND (binding_issued_at IS NULL OR binding_issued_at<clock_timestamp()-interval '30 seconds')
    RETURNING binding_expires_at`;
  if (!rows.length) throw new HttpError(409, '請先驗證 webhook，或等候 30 秒後再產生綁定碼');
  return rows[0].binding_expires_at;
}
export async function lineWebhookConnection(id: string) {
  const rows = await requireSql()`SELECT c.*,t.token_encrypted FROM user_line_connections c
    JOIN user_line_bot_tokens t ON t.user_id=c.user_id JOIN users u ON u.id=c.user_id
    WHERE c.id=${id}::uuid AND NOT u.disabled`;
  return rows[0] ?? null;
}
export async function verifyLineConnection(id: string) {
  await requireSql()`UPDATE user_line_connections SET webhook_verified_at=clock_timestamp() WHERE id=${id}::uuid`;
}
export async function bindLineRecipient(id: string, hash: string, recipient: string) {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
    const rows = await tx`UPDATE user_line_connections SET recipient_id=${recipient},bound_at=clock_timestamp(),
      binding_hash=NULL,binding_expires_at=NULL,enabled=true,enabled_since=clock_timestamp(),last_error=NULL
      WHERE id=${id}::uuid AND binding_hash=${hash} AND binding_expires_at>clock_timestamp()
      AND webhook_verified_at IS NOT NULL RETURNING user_id`;
    if (!rows.length) return false;
    await tx`UPDATE line_notification_outbox SET status='cancelled' WHERE connection_id=${id}::uuid AND status='pending'`;
    return true;
  });
}
export async function unbindLineRecipient(id: string, recipient: string) {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    const rows = await tx`UPDATE user_line_connections SET recipient_id=NULL,bound_at=NULL,enabled=false,
      binding_hash=NULL,binding_expires_at=NULL WHERE id=${id}::uuid AND recipient_id=${recipient} RETURNING id`;
    if (rows.length) await tx`UPDATE line_notification_outbox SET status='cancelled' WHERE connection_id=${id}::uuid AND status='pending'`;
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
