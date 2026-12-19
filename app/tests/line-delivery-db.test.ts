import { beforeAll, afterAll, describe, expect, it, spyOn } from 'bun:test';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { dbClient } from '../src/db/client';
import { ensureAuthSchema } from '../src/db/schema/auth.schema';
import { ensureLineBotSchema } from '../src/db/schema/line-bot.schema';
import { ensureClothesSchema } from '../src/db/schema/clothes.schema';
import { ensureDryingSchema, ensureDetectionSchema } from '../src/db/schema/drying.schema';
import { ensureClaimsSchema } from '../src/db/schema/claims.schema';
import { ensureNotificationsSchema, ensureNotificationOwnershipSchema } from '../src/db/schema/notifications.schema';
import { createUser } from '../src/db/repositories/auth.repo';
import { saveLineBotToken } from '../src/services/integrations/line-bot.service';
import { decryptLineToken } from '../src/services/integrations/line-account.service';
import { encryptSecret } from '../src/lib/secret-storage';
import * as connections from '../src/db/repositories/line-connections.repo';
import { enqueueLineDry, recordLineWeather, submitNextLine, type LineSubmission } from '../src/db/repositories/line-delivery.repo';
import { setClipNotificationOwner } from '../src/db/repositories/notifications.repo';
import { createApp } from '../src/app';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const app = createApp();
const previousKey = process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
const secret = randomBytes(16).toString('hex');
const recipient = 'U'+'a'.repeat(32), otherRecipient = 'U'+'b'.repeat(32);
const botIds = ['U'+'1'.repeat(32), 'U'+'2'.repeat(32)];
const tokens = [randomBytes(32).toString('base64'), randomBytes(32).toString('base64')];
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

integration('account-specific LINE binding and delivery', () => {
  const users: number[] = [], ids: string[] = [];
  let clipId: string, sessionId: string;
  beforeAll(async () => {
    if (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
      !/^\/(?:qa|[a-z0-9_-]*test[a-z0-9_-]*)$/i.test(new URL(process.env.TEST_DATABASE_URL!).pathname)) {
      throw new Error('Disposable qa/test database required');
    }
    process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    if (!await dbClient.connect()) throw new Error('Test DB unavailable');
    const sql = dbClient.sql;
    await sql.unsafe(await Bun.file(new URL('../../db/init.sql',import.meta.url)).text()).simple();
    await ensureAuthSchema(false); await ensureLineBotSchema(); await ensureLineBotSchema();
    await ensureClothesSchema(); await ensureDryingSchema(); await ensureClaimsSchema();
    await ensureDetectionSchema(); await ensureNotificationsSchema(); await ensureNotificationOwnershipSchema();
    for (let i=0; i<2; i++) {
      const user = await createUser('line-send-'+randomBytes(6).toString('hex'),randomBytes(24).toString('hex'), i===0?'administrator':'viewer');
      users.push(user.id);
      await saveLineBotToken(user.id, tokens[i]!);
      const id = await connections.saveLineConnection(user.id, await connections.lineAccountToken(user.id), botIds[i]!, 'Test Bot',
        encryptSecret(secret, 'LINE_BOT_TOKEN_ENCRYPTION_KEY', `line-channel-secret:user:${user.id}`));
      ids.push(id!);
    }
  });
  afterAll(async () => {
    const sql = dbClient.sql;
    if (sessionId) await sql`DELETE FROM drying_sessions WHERE id=${sessionId}::uuid`;
    if (clipId) await sql`DELETE FROM clips WHERE id=${clipId}::uuid`;
    for (const id of users) await sql`DELETE FROM users WHERE id=${id}`;
    await dbClient.close();
    if (previousKey === undefined) delete process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
    else process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = previousKey;
  });
  const webhook = (index: number, events: unknown[], signed = true, destination = botIds[index]) => {
    const body = JSON.stringify({ destination, events });
    return app.request('/api/v1/integrations/line/webhook/'+ids[index], { method:'POST',
      headers:{'Content-Type':'application/json', ...(signed?{'x-line-signature':createHmac('sha256',secret).update(body).digest('base64')}:{})}, body });
  };
  it('accepts only the correct channel signature and protects account management with sessions', async () => {
    expect((await app.request('/api/v1/auth/line-connection')).status).toBe(401);
    expect((await webhook(0, [], false)).status).toBe(401);
    expect((await webhook(0, [], true, botIds[1])).status).toBe(400);
    expect((await webhook(0, [])).status).toBe(200);
    expect((await webhook(1, [])).status).toBe(200);
    expect((await connections.lineConnectionMetadata(users[0]!)).webhook_verified_at).not.toBeNull();
  });
  it('binds only with a one-use, unexpired code in one-to-one chat', async () => {
    const code = randomBytes(16).toString('hex').toUpperCase();
    await connections.issueLineBinding(users[0]!, digest(code));
    const message = { type:'message', replyToken:'binding-test-reply', source:{type:'group',userId:recipient},
      message:{type:'text',text:'綁定 '+code} };
    expect((await webhook(0,[message])).status).toBe(200);
    expect((await connections.lineConnectionMetadata(users[0]!)).bound).toBe(false);
    const fetchMock = spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}'));
    try {
      expect((await webhook(0,[{...message,source:{type:'user',userId:recipient}}])).status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally { fetchMock.mockRestore(); }
    expect((await connections.lineConnectionMetadata(users[0]!)).bound).toBe(true);
    expect(await connections.bindLineRecipient(ids[0]!, digest(code), otherRecipient)).toBe(false);
    expect(await connections.bindLineRecipient(ids[1]!, digest(code), otherRecipient)).toBe(false);
    await connections.issueLineBinding(users[1]!, digest('other-code'));
    await dbClient.sql`UPDATE user_line_connections SET binding_expires_at=now()-interval '1 second' WHERE id=${ids[1]}::uuid`;
    expect(await connections.bindLineRecipient(ids[1]!,digest('other-code'),otherRecipient)).toBe(false);
    await dbClient.sql`UPDATE user_line_connections SET binding_expires_at=now()+interval '1 minute' WHERE id=${ids[1]}::uuid`;
    expect(await connections.bindLineRecipient(ids[1]!,digest('other-code'),otherRecipient)).toBe(true);
  });
  it('uses each owner’s token and recipient, deduplicates dry events and weather kinds', async () => {
    const sql = dbClient.sql;
    const clips = await sql`INSERT INTO clips(name,is_demo) VALUES(${'LINE scope '+randomBytes(6).toString('hex')},false) RETURNING id`;
    clipId=clips[0].id;
    await setClipNotificationOwner(users[0]!,clipId,users[0]!);
    const sessions = await sql`INSERT INTO drying_sessions(clip_id,started_at,is_demo) VALUES(${clipId}::uuid,now(),false) RETURNING id`;
    sessionId=sessions[0].id;
    await sql`INSERT INTO drying_notices(clip_id,session_id,kind) VALUES(${clipId}::uuid,${sessionId}::uuid,'stage2')`;
    await enqueueLineDry(); await enqueueLineDry();
    const outbox = await sql`SELECT connection_id FROM line_notification_outbox WHERE event_key=${'dry:'+sessionId}`;
    expect(outbox.length).toBe(1); expect(outbox[0].connection_id).toBe(ids[0]);
    const submitted: LineSubmission[] = [];
    const submit = async (job: LineSubmission) => { submitted.push(job); return { accepted:true,retry:false,reason:'ACCEPTED' }; };
    expect(await submitNextLine(submit)).toBe(true);
    expect(submitted[0]?.recipient).toBe(recipient);
    expect(decryptLineToken(submitted[0]!.userId,submitted[0]!.encryptedToken)).toBe(tokens[0]);
    expect(await submitNextLine(submit)).toBe(false);
    for (const kind of ['suitable','unsuitable'] as const) {
      await recordLineWeather(kind,'2026-12-19'); await recordLineWeather(kind,'2026-12-19');
      await submitNextLine(submit); await submitNextLine(submit);
      expect(await submitNextLine(submit)).toBe(false);
    }
    expect(submitted.length).toBe(5);
    for (const job of submitted) {
      const index=users.indexOf(job.userId);
      expect(decryptLineToken(job.userId,job.encryptedToken)).toBe(tokens[index]);
      expect(job.recipient).toBe(index===0?recipient:otherRecipient);
    }
  });
  it('rechecks authorization after queueing; unknown weather and disabled preferences never submit', async () => {
    await recordLineWeather('unsuitable','2026-12-20');
    await recordLineWeather(null,'2026-12-20');
    let sent=0;
    const submit = async () => { sent++; return {accepted:true,retry:false,reason:'ACCEPTED'}; };
    await submitNextLine(submit); await submitNextLine(submit);
    expect(sent).toBe(0);
    await connections.enqueueLineTest(users[0]!);
    await connections.setLinePreferences(users[0]!,false,true,true);
    expect(await submitNextLine(submit)).toBe(false);
    expect(sent).toBe(0);
  });
  it('replacing a token destroys old bindings and queued messages', async () => {
    await connections.enqueueLineTest(users[1]!);
    const oldId=ids[1]!;
    await saveLineBotToken(users[1]!,randomBytes(32).toString('base64'));
    expect(await connections.lineConnectionMetadata(users[1]!)).toBeNull();
    expect((await dbClient.sql`SELECT id FROM line_notification_outbox WHERE connection_id=${oldId}::uuid`).length).toBe(0);
    expect((await webhook(1,[])).status).toBe(404);
  });
});
