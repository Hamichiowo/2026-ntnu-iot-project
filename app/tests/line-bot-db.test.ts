import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app';
import { dbClient } from '../src/db/client';
import { ensureAuthSchema } from '../src/db/schema/auth.schema';
import { ensureLineBotSchema } from '../src/db/schema/line-bot.schema';
import { ensureClothesSchema } from '../src/db/schema/clothes.schema';
import { ensureClaimsSchema } from '../src/db/schema/claims.schema';
import { claimDevice, removeRealClip } from '../src/db/repositories/clips.repo';
import { ensureDryingSchema, ensureDetectionSchema } from '../src/db/schema/drying.schema';
import { ensureNotificationOwnershipSchema } from '../src/db/schema/notifications.schema';
import { claimPushJob, enqueueDryNotices, registerPushDevice, saveNotificationPreferences, setClipNotificationOwner, finishPushJob, submitAuthorizedPush, enqueueTest, recordAppWeather } from '../src/db/repositories/notifications.repo';
import { notificationText } from '../src/services/notifications/messages';
import { lineNotificationText } from '../src/services/notifications/line-dispatcher';
import { bootstrapAdministrator, createUser, cleanupAuthData } from '../src/db/repositories/auth.repo';
const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const app = createApp();
const password = randomBytes(24).toString('base64');
const testSuffix = randomBytes(6).toString('hex');
const previousKey = process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
const previousSecure = process.env.AUTH_COOKIE_SECURE;
type Actor = { id: number; cookie: string; csrf: string };
async function login(username: string): Promise<Actor> {
  const response = await app.request('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  expect(response.status).toBe(200);
  const data = await response.json() as { user: { id: number }; csrfToken: string };
  return { id: data.user.id, csrf: data.csrfToken, cookie: response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') };
}
const endpoint = '/api/v1/auth/line-bot-token';
function request(actor: Actor | null, method = 'GET', body?: unknown, csrf = true) {
  return app.request(endpoint, { method, headers: { ...(actor ? { Cookie: actor.cookie, ...(csrf ? { 'X-CSRF-Token': actor.csrf } : {}) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
async function configured(actor: Actor): Promise<boolean> {
  const response = await request(actor);
  expect(response.status).toBe(200);
  return Boolean((await response.json() as { bot: unknown }).bot);
}
integration('LINE token and notification account boundaries', () => {
  let admin: Actor, viewer: Actor;
  beforeAll(async () => {
    if (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL || !/^\/(?:qa|[a-z0-9_-]*test[a-z0-9_-]*)$/i.test(new URL(process.env.TEST_DATABASE_URL!).pathname)) {
          throw new Error('Integration tests require an explicitly selected disposable qa/test database');
        }
        process.env.AUTH_COOKIE_SECURE = 'false';
    process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    if (!await dbClient.connect()) throw new Error('Test database unavailable');
    await dbClient.sql`CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await ensureAuthSchema(false); await ensureLineBotSchema(); await ensureLineBotSchema();
    await bootstrapAdministrator(`line-admin-${testSuffix}`, password);
        await dbClient.sql.unsafe(await Bun.file(new URL('../../db/init.sql',import.meta.url)).text()).simple();
        await ensureClothesSchema();
        await ensureDryingSchema();
        await ensureClaimsSchema();
        await ensureDetectionSchema();
        await ensureNotificationOwnershipSchema();
        await ensureNotificationOwnershipSchema();
    await createUser(`line-viewer-${testSuffix}`, password, 'viewer');
    admin = await login(`line-admin-${testSuffix}`); viewer = await login(`line-viewer-${testSuffix}`);
  });
  afterAll(async () => {
    await dbClient.close();
    if (previousKey === undefined) delete process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY; else process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = previousKey;
    if (previousSecure === undefined) delete process.env.AUTH_COOKIE_SECURE; else process.env.AUTH_COOKIE_SECURE = previousSecure;
  });
  it('requires authentication, CSRF and server-selected ownership', async () => {
    const token = randomBytes(32).toString('base64');
    expect((await request(null)).status).toBe(401);
    expect((await request(admin, 'PUT', { token }, false)).status).toBe(403);
    expect((await request(admin, 'PUT', { token, user_id: viewer.id })).status).toBe(400);
  });
  it('replaces the same row and never returns or stores plaintext', async () => {
    const first = randomBytes(32).toString('base64'), second = randomBytes(32).toString('base64');
    const mock=spyOn(globalThis,'fetch').mockImplementation((async (_url: string | Request | URL,_options?: RequestInit)=>
      new Response(JSON.stringify({userId:'U'+'c'.repeat(32),displayName:'智慧衣夾',basicId:'@test'}))) as typeof fetch);
    try {
      expect((await request(admin, 'PUT', { token: first,secret:'a'.repeat(32) })).status).toBe(200);
      expect((await request(admin, 'PUT', { token: second,secret:'a'.repeat(32) })).status).toBe(200);
    } finally {mock.mockRestore();}
    const rows = await dbClient.sql`SELECT token_encrypted FROM line_shared_bot`;
    expect(rows.length).toBe(1);
    expect(Buffer.from(rows[0].token_encrypted).includes(Buffer.from(second))).toBe(false);
    const response = await request(admin); const text = await response.text();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(text.includes(first)).toBe(false); expect(text.includes(second)).toBe(false);
    expect(text.includes('token_encrypted')).toBe(false);
    expect(text.includes('secret_encrypted')).toBe(false);
    expect((await request(viewer)).status).toBe(403);
  });
  it('denies a viewer all shared credential management while allowing personal binding', async () => {
    expect((await request(viewer, 'PUT', { token: randomBytes(32).toString('base64') })).status).toBe(403);
    expect((await request(viewer, 'DELETE')).status).toBe(403);
    expect(await configured(admin)).toBe(true);
    const response=await app.request('/api/v1/auth/line-connection',{headers:{Cookie:viewer.cookie}});
    expect(response.status).toBe(200);
    const text=await response.text();
    expect(text.includes('token_encrypted')).toBe(false);
    expect(text.includes('secret_encrypted')).toBe(false);
    await dbClient.sql`UPDATE line_shared_bot SET webhook_verified_at=now()`;
    const code=await app.request('/api/v1/auth/line-connection/binding-code',{method:'POST',
      headers:{Cookie:viewer.cookie,'X-CSRF-Token':viewer.csrf}});
    expect(code.status).toBe(200);
    expect((await app.request('/api/v1/auth/line-connection/binding-code',{method:'POST',headers:{Cookie:viewer.cookie}})).status).toBe(403);
  });
  it('restricts ownership changes to administrators with CSRF and isolates delivery by owner', async () => {
    const sql = dbClient.sql;
    const clips = await sql`INSERT INTO clips(name,is_demo) VALUES (${'Notify QA '+testSuffix},false) RETURNING id`;
    const clipId = String(clips[0].id);
    const path = '/api/v1/auth/notifications/clip-owners/' + clipId;
    const assign = (actor: Actor, csrf: boolean, userId: number | null) => app.request(path, {
      method:'PUT', headers:{Cookie:actor.cookie,'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':actor.csrf}:{})},
      body:JSON.stringify({user_id:userId}),
    });
    const devices: string[] = [];
    try {
      expect((await assign(viewer,true,viewer.id)).status).toBe(403);
      expect((await assign(admin,false,viewer.id)).status).toBe(403);
      expect((await assign(admin,true,admin.id)).status).toBe(200);
      for (const actor of [admin,viewer]) {
        const sessions = await sql`SELECT id FROM auth_sessions WHERE user_id=${actor.id} AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`;
        const device = await registerPushDevice(actor.id,String(sessions[0].id),crypto.randomUUID(),randomBytes(32).toString('hex'),randomBytes(64));
        devices.push(String(device.device_id));
        await saveNotificationPreferences(actor.id,{enabled:true,dry_enabled:true,weather_enabled:false});
      }
      const sessions = await sql`INSERT INTO drying_sessions(clip_id,started_at,is_demo) VALUES (${clipId}::uuid,now(),false) RETURNING id`;
      const sessionId = String(sessions[0].id);
      await sql`INSERT INTO drying_notices(clip_id,session_id,kind) VALUES (${clipId}::uuid,${sessionId}::uuid,'stage2')`;
      await enqueueDryNotices();
      await enqueueDryNotices();
      const queued = await sql`SELECT user_id FROM app_notification_outbox WHERE event_key=${'dry:'+sessionId}`;
      expect(queued.length).toBe(1);
      expect(queued[0].user_id).toBe(admin.id);
      const claimed = await claimPushJob();
      expect(claimed?.user_id).toBe(admin.id);
      expect(claimed?.kind).toBe('dry');
      expect((await assign(admin,true,viewer.id)).status).toBe(200);
      const cancelled = await sql`SELECT status FROM app_notification_outbox WHERE event_key=${'dry:'+sessionId}`;
      expect(cancelled[0].status).toBe('cancelled');
            if (!claimed) throw new Error('Expected an owned delivery job');
            await finishPushJob(claimed);
            await finishPushJob(claimed,{retry:false,reason:'UNREGISTERED',unregister:true});
            const unchanged = await sql`SELECT status FROM app_notification_outbox WHERE id=${claimed.id}::uuid`;
            expect(unchanged[0].status).toBe('cancelled');
            const activeDevice = await sql`SELECT enabled FROM app_notification_devices WHERE id=${claimed.device_id}::uuid`;
            expect(activeDevice[0].enabled).toBe(true);
      await enqueueDryNotices();
      expect(await claimPushJob()).toBeNull();
      const other = await app.request('/api/v1/auth/notifications/clip-owners',{headers:{Cookie:admin.cookie}});
      expect(other.status).toBe(200);
      await setClipNotificationOwner(admin.id,clipId,null);
      await enqueueDryNotices();
      expect(await claimPushJob()).toBeNull();
      const unowned = await sql`SELECT count(*)::int AS count FROM notification_clip_owners WHERE clip_id=${clipId}::uuid`;
      expect(unowned[0].count).toBe(0);
    } finally {
      for (const id of devices) await sql`DELETE FROM app_notification_devices WHERE id=${id}::uuid`;
      await sql`DELETE FROM drying_sessions WHERE clip_id=${clipId}::uuid`;
            await sql`DELETE FROM clips WHERE id=${clipId}::uuid`;
    }
  });
  it('removing and re-adding a QR clip preserves data but never revives notification ownership', async () => {
    const sql = dbClient.sql;
    const deviceId = randomBytes(6).toString('hex').toUpperCase();
    const clip = await claimDevice(deviceId, 'QR notification '+testSuffix);
    try {
      await setClipNotificationOwner(admin.id, clip.id, admin.id);
      await sql.begin(async (tx: typeof sql) => {
        await tx`SELECT id FROM clips WHERE id=${clip.id}::uuid FOR UPDATE`;
        expect(await removeRealClip(tx, clip.id)).not.toBe(false);
      });
      expect((await sql`SELECT * FROM notification_clip_owners WHERE clip_id=${clip.id}::uuid`).length).toBe(0);
      await expect(setClipNotificationOwner(admin.id, clip.id, admin.id)).rejects.toThrow('找不到');
      const restored = await claimDevice(deviceId, null);
      expect(restored.id).toBe(clip.id);
      expect((await sql`SELECT * FROM notification_clip_owners WHERE clip_id=${clip.id}::uuid`).length).toBe(0);
    } finally {
      await sql`DELETE FROM clips WHERE id=${clip.id}::uuid`;
    }
  });
  it('queues both weather verdicts with shared LINE text and rejects stale conditions before FCM submission', async () => {
    const sql = dbClient.sql;
    const sessions = await sql`SELECT id FROM auth_sessions WHERE user_id=${admin.id} AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`;
    const device = await registerPushDevice(admin.id,String(sessions[0].id),crypto.randomUUID(),randomBytes(32).toString('hex'),randomBytes(64));
    try {
      await saveNotificationPreferences(admin.id,{enabled:true,dry_enabled:true,weather_enabled:true});
      for (const verdict of ['suitable','unsuitable'] as const) {
        await recordAppWeather(verdict,'weather-qa-'+testSuffix);
        await recordAppWeather(verdict,'weather-qa-'+testSuffix);
        const job = await claimPushJob();
        expect(job?.weather_verdict).toBe(verdict);
        expect(notificationText('weather',verdict)).toBe(lineNotificationText({kind:verdict,label:null}));
        if (!job) throw Error('Expected weather job');
        let sent=0;
        expect(await submitAuthorizedPush(job,async()=>{sent++;})).toBe(true);
        expect(sent).toBe(1);
        expect(await claimPushJob()).toBeNull();
      }
      await recordAppWeather('unsuitable','weather-qa-next-'+testSuffix);
      const job = await claimPushJob();
      if (!job) throw Error('Expected weather job');
      await recordAppWeather(null,'weather-qa-next-'+testSuffix);
      expect(await submitAuthorizedPush(job,async()=>{throw Error('Must not send');})).toBe(false);
    } finally { await sql`DELETE FROM app_notification_devices WHERE id=${device.device_id}::uuid`; }
  });
  it('serializes crossed device registrations and opposing ownership assignments', async () => {
      const sql = dbClient.sql;
      const ids = [crypto.randomUUID(),crypto.randomUUID()];
      const hashes = [randomBytes(32).toString('hex'),randomBytes(32).toString('hex')];
      const actorSessions = [];
      for (const actor of [admin,viewer]) {
        const rows = await sql`SELECT id FROM auth_sessions WHERE user_id=${actor.id} AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`;
        actorSessions.push(String(rows[0].id));
      }
      try {
        await registerPushDevice(admin.id,actorSessions[0]!,ids[0]!,hashes[0]!,randomBytes(64));
        await registerPushDevice(viewer.id,actorSessions[1]!,ids[1]!,hashes[1]!,randomBytes(64));
        const crossed = await Promise.all([
          registerPushDevice(admin.id,actorSessions[0]!,ids[0]!,hashes[1]!,randomBytes(64)),
          registerPushDevice(viewer.id,actorSessions[1]!,ids[1]!,hashes[0]!,randomBytes(64)),
        ]);
        expect(crossed[0].user_id).toBe(admin.id);
        expect(crossed[1].user_id).toBe(viewer.id);
      } finally {
        for (const id of ids) await sql`DELETE FROM app_notification_devices WHERE installation_id=${id}::uuid`;
      }
      const secondAdmin = await createUser(`other-admin-${testSuffix}`,password,'administrator');
      const clips = await sql`INSERT INTO clips(name,is_demo) VALUES (${'Cross A '+testSuffix},false),(${'Cross B '+testSuffix},false) RETURNING id`;
      try {
        await Promise.all([
          setClipNotificationOwner(admin.id,String(clips[0].id),secondAdmin.id),
          setClipNotificationOwner(secondAdmin.id,String(clips[1].id),admin.id),
        ]);
        const owners = await sql`SELECT user_id FROM notification_clip_owners WHERE clip_id=${clips[0].id}::uuid OR clip_id=${clips[1].id}::uuid`;
        expect(owners.length).toBe(2);
      } finally {
        for (const clip of clips) await sql`DELETE FROM clips WHERE id=${clip.id}::uuid`;
        await sql`DELETE FROM users WHERE id=${secondAdmin.id}`;
      }
    });
    it('replaces registration generations and serializes provider submission with logout', async () => {
      const sql = dbClient.sql;
      const sessions = await sql`SELECT id FROM auth_sessions WHERE user_id=${viewer.id} AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`;
      const sessionId = String(sessions[0].id), installationId = crypto.randomUUID();
      const tokenHash = randomBytes(32).toString('hex');
      try {
        const first = await registerPushDevice(viewer.id,sessionId,installationId,tokenHash,randomBytes(64));
        const identical = await registerPushDevice(viewer.id,sessionId,installationId,tokenHash,randomBytes(64));
        expect(identical.device_id).toBe(first.device_id);
        await enqueueTest(viewer.id,String(first.device_id));
        const oldJob = await claimPushJob();
        if (!oldJob) throw new Error('Expected first test job');
        const replacement = await registerPushDevice(viewer.id,sessionId,installationId,randomBytes(32).toString('hex'),randomBytes(64));
        expect(replacement.device_id).not.toBe(first.device_id);
        let submissions = 0;
        expect(await submitAuthorizedPush(oldJob,async () => { submissions++; })).toBe(false);
        expect(submissions).toBe(0);
        await finishPushJob(oldJob,{retry:false,reason:'UNREGISTERED',unregister:true});
        const enabled = await sql`SELECT enabled FROM app_notification_devices WHERE id=${replacement.device_id}::uuid`;
        expect(enabled[0].enabled).toBe(true);
        await enqueueTest(viewer.id,String(replacement.device_id));
        const currentJob = await claimPushJob();
        if (!currentJob) throw new Error('Expected replacement test job');
              await enqueueTest(viewer.id,String(replacement.device_id));
              const unsentJob = await claimPushJob();
              if (!unsentJob) throw new Error('Expected a separate claimed, unsent job');
              await expect(enqueueTest(viewer.id,String(replacement.device_id))).rejects.toThrow('測試通知過於頻繁');
        let release: (() => void) | undefined;
        let started: (() => void) | undefined;
        const gate = new Promise<void>(resolve => { release=resolve; });
        const entered = new Promise<void>(resolve => { started=resolve; });
        const sending = submitAuthorizedPush(currentJob,async () => { submissions++;started?.();await gate; });
        await entered;
        const revoking = Promise.resolve(app.request('/api/v1/auth/logout',{
                method:'POST',headers:{Cookie:viewer.cookie,'X-CSRF-Token':viewer.csrf},
              }));
        try {
          expect(await Promise.race([revoking.then(()=>'revoked'),Bun.sleep(80).then(()=>'waiting')])).toBe('waiting');
        } finally { release?.(); }
        expect(await sending).toBe(true);
        expect((await revoking).status).toBe(200);
              const unsentRows = await sql`SELECT status FROM app_notification_outbox WHERE id=${unsentJob.id}::uuid`;
              expect(unsentRows[0].status).toBe('sending');
              expect(await submitAuthorizedPush(unsentJob,async () => { submissions++; })).toBe(false);
        expect(await submitAuthorizedPush(currentJob,async () => { submissions++; })).toBe(false);
        expect(submissions).toBe(1);
      } finally {
        await sql`DELETE FROM app_notification_devices WHERE installation_id=${installationId}::uuid`;
      }
    });
    it('does not enqueue or claim notifications for expired or revoked sessions', async () => {
      const sql = dbClient.sql;
      const clips = await sql`INSERT INTO clips(name,is_demo) VALUES (${'Session QA '+testSuffix},false) RETURNING id`;
      const clipId = String(clips[0].id);
      const sessions = await sql`SELECT id,expires_at FROM auth_sessions WHERE user_id=${admin.id} AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`;
      const authId = String(sessions[0].id);
      const device = await registerPushDevice(admin.id,authId,crypto.randomUUID(),randomBytes(32).toString('hex'),randomBytes(64));
      try {
        await setClipNotificationOwner(admin.id,clipId,admin.id);
        await saveNotificationPreferences(admin.id,{enabled:true,dry_enabled:true,weather_enabled:false});
        const drying = await sql`INSERT INTO drying_sessions(clip_id,started_at,is_demo) VALUES (${clipId}::uuid,now(),false) RETURNING id`;
        const dryingId = String(drying[0].id);
        await sql`INSERT INTO drying_notices(clip_id,session_id,kind) VALUES (${clipId}::uuid,${dryingId}::uuid,'stage2')`;
        await sql`UPDATE auth_sessions SET expires_at=now()-interval '1 second' WHERE id=${authId}::uuid`;
        await enqueueDryNotices();
        const empty = await sql`SELECT id FROM app_notification_outbox WHERE event_key=${'dry:'+dryingId}`;
        expect(empty.length).toBe(0);
        await sql`UPDATE auth_sessions SET expires_at=${sessions[0].expires_at} WHERE id=${authId}::uuid`;
        await enqueueDryNotices();
        const queued = await sql`SELECT id FROM app_notification_outbox WHERE event_key=${'dry:'+dryingId}`;
        expect(queued.length).toBe(1);
        await sql`UPDATE auth_sessions SET expires_at=now()-interval '1 second' WHERE id=${authId}::uuid`;
        expect(await claimPushJob()).toBeNull();
        await sql`UPDATE auth_sessions SET expires_at=${sessions[0].expires_at},revoked_at=now() WHERE id=${authId}::uuid`;
        expect(await claimPushJob()).toBeNull();
        const disabled = await sql`SELECT enabled FROM app_notification_devices WHERE id=${device.device_id}::uuid`;
        expect(disabled[0].enabled).toBe(false);
      } finally {
        await sql`DELETE FROM app_notification_devices WHERE id=${device.device_id}::uuid`;
        await sql`DELETE FROM drying_sessions WHERE clip_id=${clipId}::uuid`;
        await sql`DELETE FROM clips WHERE id=${clipId}::uuid`;
      }
    });
  it('skips an account undergoing credential changes during expired-session maintenance', async () => {
    const sql = dbClient.sql;
    const username = `cleanup-${testSuffix}`;
    const account = await createUser(username,password,'viewer');
    await login(username);
    const sessions = await sql`SELECT id FROM auth_sessions WHERE user_id=${account.id} AND revoked_at IS NULL`;
    const sessionId = String(sessions[0].id);
    const device = await registerPushDevice(account.id,sessionId,crypto.randomUUID(),randomBytes(32).toString('hex'),randomBytes(64));
    try {
      await sql`UPDATE auth_sessions SET expires_at=clock_timestamp()-interval '8 days',
        absolute_expires_at=clock_timestamp()-interval '8 days' WHERE id=${sessionId}::uuid`;
      let started: (() => void) | undefined;
      let release: (() => void) | undefined;
      const entered = new Promise<void>(resolve => {started=resolve;});
      const gate = new Promise<void>(resolve => {release=resolve;});
      const changing = sql.begin(async (tx: typeof sql) => {
        await tx`UPDATE users SET password_changed_at=clock_timestamp() WHERE id=${account.id}`;
        started?.();
        await gate;
        await tx`UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=${account.id} AND revoked_at IS NULL`;
      });
      await entered;
      const cleaning = cleanupAuthData();
      try {
        expect(await Promise.race([cleaning.then(()=>'cleaned'),Bun.sleep(300).then(()=>'blocked')])).toBe('cleaned');
        const retained = await sql`SELECT id FROM auth_sessions WHERE id=${sessionId}::uuid`;
        expect(retained.length).toBe(1);
      } finally {release?.();}
      await changing;
      await cleaning;
      await cleanupAuthData();
      const removed = await sql`SELECT id FROM auth_sessions WHERE id=${sessionId}::uuid`;
      expect(removed.length).toBe(0);
      const detached = await sql`SELECT session_id,enabled FROM app_notification_devices WHERE id=${device.device_id}::uuid`;
      expect(detached[0].session_id).toBeNull();
      expect(detached[0].enabled).toBe(false);
    } finally {await sql`DELETE FROM users WHERE id=${account.id}`;}
  });
});
