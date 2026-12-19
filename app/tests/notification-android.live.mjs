// Explicit live-delivery QA: sends only to the locally controlled emulator in the isolated QA DB.
// Requires NOTIFICATION_LIVE_QA=1, an authorized SSH control socket, and the QA APK already running.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

if (process.env.NOTIFICATION_LIVE_QA !== '1') throw new Error('Live QA requires explicit opt-in');
const socket = process.env.NOTIFICATION_QA_SSH_SOCKET;
const sshHost = process.env.NOTIFICATION_QA_SSH_HOST;
if (!socket || !sshHost) throw new Error('QA SSH socket and host required');
const adb = process.env.ADB_PATH;
if (!adb) throw new Error('ADB_PATH required');
const serial = 'emulator-5580', pkg = 'tw.hamichi.smartclothespin';
const target = new URL(process.env.NOTIFICATION_ANDROID_QA_ORIGIN ?? 'http://10.0.2.2:4173');
if (target.hostname !== '10.0.2.2' || target.protocol !== 'http:') throw new Error('Only the emulator loopback QA origin is allowed');
const origin = target.origin;
let stage = 'connect';
const watchdog = setTimeout(() => {
  console.error(JSON.stringify({ failedStage: stage, errorType: 'QA deadline exceeded' }));
  process.exit(1);
}, 300000);
watchdog.unref();
const { _android } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
let device;
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
function database(code, input = {}) {
  const source = `import {dbClient} from './src/db/client'; const url=new URL(process.env.DATABASE_URL); if(url.hostname!=="clothespin-notify-qa-db"||url.pathname!=="/qa")throw Error("Not QA"); const input=await Bun.stdin.json(); if(!await dbClient.connect(1))throw Error("DB unavailable"); ${code}; await dbClient.close();`;
  const text = execFileSync('ssh', ['-S', socket, sshHost, `docker exec -i clothespin-notify-qa-app bun -e ${quote(source)}`], {
    input: JSON.stringify(input), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000,
  });
  const line = text.split('\n').find(value => value.startsWith('QA_RESULT='));
  return line ? JSON.parse(line.slice('QA_RESULT='.length)) : null;
}
function shell(...args) {
  return execFileSync(adb, ['-s', serial, 'shell', ...args], { encoding: 'utf8', timeout: 15000, stdio: ['ignore','pipe','pipe'] });
}
async function tapNative({ resourceSuffix, text }) {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (text) shell('cmd', 'statusbar', 'expand-notifications');
    shell('uiautomator', 'dump', '/sdcard/notification-qa-window.xml');
    const xml = shell('cat', '/sdcard/notification-qa-window.xml');
    const selection = JSON.parse(execFileSync('python3', ['-c', `
import json,sys,xml.etree.ElementTree as ET
value=json.load(sys.stdin); root=ET.fromstring(value['xml'])
parents={child:parent for parent in root.iter() for child in parent}
for node in root.iter():
    match=node.get('resource-id','').endswith(value['resourceSuffix']) if value.get('resourceSuffix') else node.get('text')==value.get('text')
    if not match: continue
    if value.get('resourceSuffix') or node.get('resource-id') in ['android:id/text','android:id/big_text']:
        print(json.dumps({'bounds':node.get('bounds'),'expand':False}));sys.exit(0)
    ancestor=node
    while ancestor is not None:
        if ancestor.get('resource-id','').endswith('/notification_children_container'):
            button=next((item for item in ancestor.iter() if item.get('resource-id','').endswith('/expand_button')),None)
            if button is not None and button.get('content-desc','').lower() in ['expand','展開']:
                print(json.dumps({'bounds':button.get('bounds'),'expand':True}));sys.exit(0)
            break
        ancestor=parents.get(ancestor)
print('null')
`], { input: JSON.stringify({ xml, resourceSuffix, text }), encoding: 'utf8', timeout: 5000 }));
    const bounds = selection?.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (bounds) {
      shell('input', 'tap', String(Math.floor((Number(bounds[1]) + Number(bounds[3])) / 2)), String(Math.floor((Number(bounds[2]) + Number(bounds[4])) / 2)));
      if (selection.expand) { await new Promise(resolve => setTimeout(resolve, 300)); continue; }
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Native QA control not found');
}
const suffix = randomBytes(4).toString('hex');
const credentials = { username: `live-qa-${suffix}`, viewer: `live-viewer-${suffix}`, password: randomBytes(24).toString('base64') };
stage = 'prepare';
let page;
const results = [];
try {
  database(`import {bootstrapAdministrator,createUser} from './src/db/repositories/auth.repo'; await bootstrapAdministrator(input.username,input.password); await createUser(input.viewer,input.password,"viewer");`, credentials);
  shell('pm', 'revoke', pkg, 'android.permission.POST_NOTIFICATIONS');
  shell('pm', 'clear-permission-flags', pkg, 'android.permission.POST_NOTIFICATIONS', 'user-set', 'user-fixed');
  shell('am', 'start', '-n', `${pkg}/.MainActivity`);
  device = (await _android.devices()).find(item => item.serial() === serial);
  if (!device) throw new Error('Controlled QA emulator not found');
  page = await (await device.webView({ pkg })).page();
  stage = 'login';
  await page.goto(origin + '/settings');
  await page.getByRole('textbox', { name: '帳號', exact: true }).fill(credentials.username);
  await page.locator('input[type="password"]').fill(credentials.password);
  await page.getByRole('button', { name: '安全登入', exact: true }).click();
  await page.waitForURL('**/settings');
  const card = page.getByRole('region', { name: 'App 通知', exact: true });
  await card.getByText('推播服務已設定', { exact: true }).waitFor();
  await card.getByRole('switch', { name: '啟用此帳號的通知', exact: true }).check();
  await card.getByRole('button', { name: '儲存通知偏好', exact: true }).click();
  await card.getByText('通知偏好已儲存。', { exact: true }).waitFor();
  stage = 'permission-denial';
  await card.getByRole('button', { name: '啟用這支裝置', exact: true }).click();
  await tapNative({ resourceSuffix: ':id/permission_deny_button' });
  await card.getByRole('alert').waitFor();
  const before = await page.evaluate(async () => (await (await fetch('/api/v1/auth/notifications')).json()).devices.length);
  assert.equal(before, 0);
  results.push('denied permission does not register a device');
  stage = 'permission-and-token';
  await card.getByRole('button', { name: '啟用這支裝置', exact: true }).click();
  await tapNative({ resourceSuffix: ':id/permission_allow_button' });
  await card.getByText('已綁定目前帳號', { exact: true }).waitFor({ timeout: 60000 });
  results.push('explicit system permission, real Firebase token and account binding');
  stage = 'capture-session';
  const cdp = await page.context().newCDPSession(page);
  const { cookies } = await cdp.send('Network.getCookies', { urls: [origin + '/'] });
  const cookie = cookies.map(item => `${item.name}=${item.value}`).join('; ');
  const session = await page.evaluate(async () => (await (await fetch('/api/v1/auth/me')).json()));
  const devices = await page.evaluate(async () => (await (await fetch('/api/v1/auth/notifications')).json()).devices);
  assert.equal(devices.length, 1);
  stage = 'background-test-send';
  shell('input', 'keyevent', '3'); // Home, not force-stop.
  const response = await fetch('http://127.0.0.1:3000/api/v1/auth/notifications/test', {
    method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': session.csrfToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: devices[0].id }),
  });
  assert.equal(response.status, 202);
  let received = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    const jobs = database(`const rows=await dbClient.sql\`SELECT o.id,o.kind,o.status,o.last_error FROM app_notification_outbox o JOIN users u ON u.id=o.user_id WHERE u.username=\${input.username} ORDER BY o.created_at DESC\`; console.log("QA_RESULT="+JSON.stringify(rows));`, { username: credentials.username });
    const job = jobs.find(item => item.kind === 'test');
    if (job?.status === 'failed') throw new Error('Provider failure: ' + job.last_error);
    if (job?.status === 'sent' && shell('cmd', 'notification', 'list').includes(job.id)) { received = true; break; }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert.equal(received, true, 'Background notification was not observed');
  results.push('real FCM test received while app is backgrounded');
  stage = 'notification-click';
  shell('cmd', 'statusbar', 'expand-notifications');
  await tapNative({ text: '智慧衣夾測試通知：你的帳號通知已啟用。' });
  await page.waitForURL(origin + '/');
  results.push('notification opens allowed application route');
  stage = 'synthetic-dry-weather';
  database(`
    import {setClipNotificationOwner,enqueueDryNotices,recordSuitableWeather} from './src/db/repositories/notifications.repo';
    const users=await dbClient.sql\`SELECT id FROM users WHERE username=\${input.username}\`;
    const userId=users[0].id;
    const clips=await dbClient.sql\`INSERT INTO clips(name,is_demo) VALUES (\${input.clipName},false) RETURNING id\`;
    await setClipNotificationOwner(userId,clips[0].id,userId);
    const sessions=await dbClient.sql\`INSERT INTO drying_sessions(clip_id,started_at,is_demo) VALUES (\${clips[0].id}::uuid,clock_timestamp(),false) RETURNING id\`;
    await dbClient.sql\`INSERT INTO drying_notices(clip_id,session_id,kind) VALUES (\${clips[0].id}::uuid,\${sessions[0].id}::uuid,'stage2')\`;
    await enqueueDryNotices();await enqueueDryNotices();
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    await recordSuitableWeather(true,day);await recordSuitableWeather(true,day);
  `, { username: credentials.username, clipName: `Live QA ${suffix}` });
  shell('input', 'keyevent', '3');
  let kinds = [], weatherEventId;
  for (let attempt = 0; attempt < 90; attempt++) {
    const jobs = database(`const rows=await dbClient.sql\`SELECT o.id,o.kind,o.status,o.last_error FROM app_notification_outbox o JOIN users u ON u.id=o.user_id WHERE u.username=\${input.username}\`; console.log("QA_RESULT="+JSON.stringify(rows));`, { username: credentials.username });
    const keys = shell('cmd', 'notification', 'list');
    weatherEventId = jobs.find(job => job.kind === 'weather')?.id;
    kinds = jobs.filter(job => ['dry','weather'].includes(job.kind) && job.status === 'sent' && keys.includes(job.id)).map(job => job.kind).sort();
    if (kinds.length === 2) break;
    if (jobs.some(job => job.status === 'failed')) throw new Error('Synthetic event delivery failed');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert.deepEqual(kinds, ['dry','weather']);
  results.push('owned synthetic dry and weather events received once despite duplicate enqueue');
  stage = 'dry-notification-route';
  shell('cmd', 'statusbar', 'expand-notifications');
  await Promise.all([
    page.waitForEvent('framenavigated', frame => frame === page.mainFrame() && frame.url().startsWith(origin)),
    tapNative({ text: '衣物已乾，可以收衣服了！' }),
  ]);
  await page.waitForURL(origin + '/');
  stage = 'weather-notification-route';
  await page.waitForLoadState('networkidle');
  assert.ok(weatherEventId);
  assert.equal(shell('cmd', 'notification', 'list').includes(weatherEventId), true, 'Unread weather notification must survive same-account rebind');
  shell('cmd', 'statusbar', 'expand-notifications');
  await tapNative({ text: '目前天氣適合晾衣服：觀測乾燥，未來 3 小時降雨機率低。請留意後續天氣變化。' });
  await page.waitForURL(origin + '/weather');
  results.push('dry and weather notifications open valid application routes');
  stage = 'unsuitable-weather';
  await page.goto(origin + '/settings');
  shell('input','keyevent','3');
  database(`import {recordAppWeather} from './src/db/repositories/notifications.repo';
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    await recordAppWeather('unsuitable',day); await recordAppWeather('unsuitable',day);`);
  const unsuitableText = '目前天氣不適合戶外晾衣服：有雨、未來 3 小時降雨機率較高，或乾燥條件不足。建議改在通風室內晾衣。';
  let unsuitableReceived = false;
  for (let attempt=0;attempt<60;attempt++) {
    if (shell('dumpsys','notification','--noredact').includes(unsuitableText)) { unsuitableReceived=true; break; }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.equal(unsuitableReceived,true);
  await tapNative({text:unsuitableText});
  await page.waitForURL(origin+'/weather');
  results.push('unsuitable weather displays the shared LINE text and opens weather');
  stage = 'logout';
  shell('am', 'start', '-n', `${pkg}/.MainActivity`);
  await page.goto(origin + '/settings');
  await page.getByRole('button', { name: '登出', exact: true }).first().click();
  await page.waitForURL(/\/login/);
  assert.equal(shell('cmd', 'notification', 'list').includes(pkg), false);
  const revoked = await fetch('http://127.0.0.1:3000/api/v1/auth/notifications/test', {
    method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': session.csrfToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: devices[0].id }),
  });
  assert.equal(revoked.status, 401);
  results.push('logout cancels local notifications and revoked session cannot enqueue');
  await device.screenshot({ path: '/tmp/opencode/notification-android-qa.png' });
  console.log(JSON.stringify({ passed: results, realFcmKinds: ['test','dry','suitable','unsuitable'], productionChanged: false }, null, 2));
} catch (error) {
  const uiErrors = page ? await page.locator('.ui-note--error').allTextContents().catch(() => []) : [];
  console.error(JSON.stringify({ failedStage: stage, errorType: error.name, message: String(error.message).replaceAll(credentials.password, '<redacted>'), uiErrors }));
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  // Some Android UIAutomator versions keep their control socket open after all assertions.
  const shutdown = setTimeout(() => {
    console.warn('QA assertions finished; closing a stalled Android automation connection.');
    process.exit(process.exitCode ?? 0);
  }, 5000);
  shutdown.unref();
  if (device) await device.close();
  clearTimeout(shutdown);
}
