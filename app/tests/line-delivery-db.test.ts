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
import { decryptSharedLineToken, migrateSharedLineBot } from '../src/services/integrations/line-account.service';
import { sharedBot, saveSharedBot } from '../src/db/repositories/line-shared.repo';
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

integration('shared LINE bot with account-specific binding and delivery', () => {
  const users: number[] = [], ids: string[] = [];
  let clipId: string, sessionId: string, webhookId: string;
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
    }
    // Simulate the existing administrator bot. The viewer has no personal token.
    await saveLineBotToken(users[0]!,tokens[0]!);
    const rows=await sql`INSERT INTO user_line_connections(user_id,bot_id,bot_name,secret_encrypted)
      VALUES(${users[0]},${botIds[0]},'Old Bot',${encryptSecret(secret,'LINE_BOT_TOKEN_ENCRYPTION_KEY',`line-channel-secret:user:${users[0]}`)}) RETURNING id`;
    webhookId=rows[0].id;
    const mock=spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({userId:botIds[0],displayName:'智慧衣夾',basicId:'@test'})));
    try { await migrateSharedLineBot(users[0]!); } finally {mock.mockRestore();}
    expect((await sharedBot()).id).toBe(webhookId);
    expect((await sql`SELECT user_id FROM user_line_bot_tokens WHERE user_id=${users[1]}`).length).toBe(0);
  });
  afterAll(async () => {
    const sql = dbClient.sql;
    if (sessionId) await sql`DELETE FROM drying_sessions WHERE id=${sessionId}::uuid`;
    if (clipId) await sql`DELETE FROM clips WHERE id=${clipId}::uuid`;
    for (const id of users) await sql`DELETE FROM users WHERE id=${id}`;
    await sql`DELETE FROM line_shared_bot`;
    await dbClient.close();
    if (previousKey === undefined) delete process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
    else process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = previousKey;
  });
  const webhook = (_index: number, events: unknown[], signed = true, destination = botIds[0]) => {
    const body = JSON.stringify({ destination, events });
    return app.request('/api/v1/integrations/line/webhook/'+webhookId, { method:'POST',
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
    ids[0]=(await connections.lineConnectionMetadata(users[0]!)).id;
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
    expect(await connections.bindLineRecipient(webhookId, digest(code), otherRecipient)).toBe(false);
    await connections.issueLineBinding(users[1]!, digest('other-code'));
    ids[1]=(await connections.lineConnectionMetadata(users[1]!)).id;
    expect(await connections.bindLineRecipient(webhookId,digest('other-code'),recipient)).toBe(false);
    await dbClient.sql`UPDATE user_line_connections SET binding_expires_at=now()-interval '1 second' WHERE id=${ids[1]}::uuid`;
    expect(await connections.bindLineRecipient(webhookId,digest('other-code'),otherRecipient)).toBe(false);
    await dbClient.sql`UPDATE user_line_connections SET binding_expires_at=now()+interval '1 minute' WHERE id=${ids[1]}::uuid`;
    expect(await connections.bindLineRecipient(webhookId,digest('other-code'),otherRecipient)).toBe(true);
  });
  it('uses one shared token but each owner’s recipient, deduplicates dry events and weather kinds', async () => {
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
    expect(decryptSharedLineToken(submitted[0]!.encryptedToken)).toBe(tokens[0]);
    expect(await submitNextLine(submit)).toBe(false);
    for (const kind of ['suitable','unsuitable'] as const) {
      await recordLineWeather(kind,'2026-12-19'); await recordLineWeather(kind,'2026-12-19');
      await submitNextLine(submit); await submitNextLine(submit);
      expect(await submitNextLine(submit)).toBe(false);
    }
    expect(submitted.length).toBe(5);
    for (const job of submitted) {
      const index=users.indexOf(job.userId);
      expect(decryptSharedLineToken(job.encryptedToken)).toBe(tokens[0]);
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
  it('unfollowing one recipient cancels only that account and leaves the shared bot available', async () => {
    await connections.enqueueLineTest(users[1]!);
    await webhook(0,[{type:'unfollow',source:{type:'user',userId:otherRecipient}}]);
    expect((await connections.lineConnectionMetadata(users[1]!)).bound).toBe(false);
    expect((await connections.lineConnectionMetadata(users[0]!)).bound).toBe(true);
    expect(await submitNextLine(async()=>{throw Error('Must not submit');})).toBe(false);
    expect((await webhook(0,[])).status).toBe(200);
  });
  it('rejects disabled-account bindings and preserves other accounts when one disconnects', async () => {
    const sql=dbClient.sql;
    await sql`UPDATE user_line_connections SET binding_issued_at=NULL WHERE user_id=${users[1]}`;
    await connections.issueLineBinding(users[1]!,digest('disabled-code'));
    await sql`UPDATE users SET disabled=true WHERE id=${users[1]}`;
    expect(await connections.bindLineRecipient(webhookId,digest('disabled-code'),otherRecipient)).toBe(false);
    await sql`UPDATE users SET disabled=false WHERE id=${users[1]}`;
    await connections.disconnectLine(users[1]!);
    expect((await connections.lineConnectionMetadata(users[0]!)).bound).toBe(true);
    expect((await connections.lineConnectionMetadata(users[1]!)).bound).toBe(false);
  });
  it('serializes shared credential replacement and invalidates codes and pending jobs', async () => {
    await connections.setLinePreferences(users[0]!,true,true,true);
    await connections.enqueueLineTest(users[0]!);
    const old=await sharedBot();
    await saveSharedBot({botId:old.bot_id,name:'智慧衣夾',basicId:'@test',token:old.token_encrypted,secret:old.secret_encrypted});
    expect((await connections.lineConnectionMetadata(users[0]!)).bound).toBe(true);
    expect((await webhook(0,[])).status).toBe(404);
    expect(await submitNextLine(async()=>{throw Error('Must not submit');})).toBe(false);
    await saveSharedBot({botId:botIds[1]!,name:'Other Bot',basicId:'@other',token:old.token_encrypted,secret:old.secret_encrypted});
    expect((await connections.lineConnectionMetadata(users[0]!)).bound).toBe(false);
  });
  it('allows only one account to claim the same LINE recipient concurrently', async () => {
    const bot=await sharedBot();
    await connections.verifyLineConnection(bot.id);
    await connections.issueLineBinding(users[0]!,digest('race-a'));
    await connections.issueLineBinding(users[1]!,digest('race-b'));
    const results=await Promise.all([
      connections.bindLineRecipient(bot.id,digest('race-a'),recipient),
      connections.bindLineRecipient(bot.id,digest('race-b'),recipient),
    ]);
    expect(results.filter(Boolean).length).toBe(1);
    const rows=await dbClient.sql`SELECT user_id FROM user_line_connections WHERE recipient_id=${recipient}`;
    expect(rows.length).toBe(1);
    // The winner cannot reuse its code to redirect already-authorized delivery.
    const index=results[0]?0:1;
    expect(await connections.bindLineRecipient(bot.id,digest(index===0?'race-a':'race-b'),otherRecipient)).toBe(false);
  });
});
