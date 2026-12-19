// Explicit production smoke with a temporary viewer; never bootstraps or changes existing users.
// Only the controlled emulator is modified. Temporary account removal runs before browser cleanup.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

if (process.env.NOTIFICATION_PRODUCTION_SMOKE !== '1') throw new Error('Explicit production smoke opt-in required');
const socket = process.env.NOTIFICATION_QA_SSH_SOCKET, host = process.env.NOTIFICATION_QA_SSH_HOST;
const adb = process.env.ADB_PATH, oldApk = process.env.OLD_APK, newApk = process.env.NEW_APK;
if (!socket || !host || !adb || !oldApk || !newApk) throw new Error('SSH, ADB and APK paths are required');
const origin = 'https://iot-web.hamichi.tw', serial = 'emulator-5580', pkg = 'tw.hamichi.smartclothespin';
const { _android } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
const suffix = randomBytes(6).toString('hex');
const credentials = { username: `release-qa-${suffix}`, password: randomBytes(24).toString('base64') };
let userId, device, page, stage = 'prepare';
const results = [];
function database(code, input = {}) {
  const source = `import {dbClient} from './src/db/client'; const url=new URL(process.env.DATABASE_URL); if(url.hostname!=="postgres"||url.pathname!=="/maps6")throw Error("Unexpected production database"); const input=await Bun.stdin.json(); if(!/^release-qa-[a-f0-9]{12}$/.test(input.username))throw Error("Invalid smoke identity"); if(!await dbClient.connect(1))throw Error("DB unavailable"); ${code}; await dbClient.close();`;
  const output = execFileSync('ssh', ['-S', socket, host, `docker exec -i ntnu-iot-app-1 bun -e ${quote(source)}`], {
    input: JSON.stringify({ ...input, username: credentials.username }), encoding: 'utf8', stdio: ['pipe','pipe','pipe'], timeout: 30000,
  });
  const line = output.split('\n').find(value => value.startsWith('SMOKE_RESULT='));
  return line ? JSON.parse(line.slice('SMOKE_RESULT='.length)) : null;
}
function adbCommand(...args) {
  return execFileSync(adb, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore','pipe','pipe'] });
}
function shell(...args) { return adbCommand('shell', ...args); }
async function allowPermission() {
  for (let i = 0; i < 8; i++) {
    shell('uiautomator', 'dump', '/sdcard/notification-release-window.xml');
    const xml = shell('cat', '/sdcard/notification-release-window.xml');
    const node = (xml.match(/<node\s[^>]*>/g) ?? []).find(value => value.includes(':id/permission_allow_button"'));
    const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (bounds) {
      shell('input', 'tap', String(Math.floor((+bounds[1] + +bounds[3]) / 2)), String(Math.floor((+bounds[2] + +bounds[4]) / 2)));
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Notification permission dialog missing');
}
async function connectPage() {
  device = (await _android.devices()).find(item => item.serial() === serial);
  if (!device) throw new Error('Emulator not found');
  return (await device.webView({ pkg })).page();
}
const deadline = setTimeout(() => {
  try { if (userId) database(`await dbClient.sql\`DELETE FROM users WHERE id=\${input.id} AND username=\${input.username} AND role='viewer'\``, { id: userId }); }
  finally { console.error(JSON.stringify({ failedStage: stage, errorType: 'Smoke deadline' })); process.exit(1); }
}, 210000);
deadline.unref();
try {
  assert.match(adbCommand('emu', 'avd', 'name'), /^smart-clothespin-qa\r?\n/);
  const created = database(`import {createUser} from './src/db/repositories/auth.repo'; const user=await createUser(input.username,input.password,"viewer"); console.log("SMOKE_RESULT="+JSON.stringify({id:user.id,role:user.role}));`, credentials);
  userId = created.id; assert.equal(created.role, 'viewer');
  stage = 'install-old-release';
  adbCommand('uninstall', pkg);
  adbCommand('install', oldApk);
  shell('am', 'start', '-n', `${pkg}/.MainActivity`);
  page = await connectPage();
  await page.goto(origin + '/settings');
  await page.getByRole('textbox', { name: '帳號', exact: true }).fill(credentials.username);
  await page.locator('input[type="password"]').fill(credentials.password);
  const loginResponse = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: '安全登入', exact: true }).click();
  assert.equal((await loginResponse).status(), 200);
  await page.waitForURL('**/settings');
  await page.getByRole('heading', { name: 'App 通知', exact: true }).waitFor();
  const marker = randomBytes(12).toString('hex');
  await page.evaluate(value => localStorage.setItem('notification-upgrade-qa', value), marker);
  stage = 'old-release-session';
  const probePath = '/api/v1/auth/me?qa_probe=' + suffix;
  const probeResponse = page.waitForResponse(response => response.url().endsWith(probePath));
  const initialSession = await page.evaluate(async path => (await (await fetch(path, { cache: 'no-store', credentials: 'include' })).json()), probePath);
  const probe = await probeResponse;
  const sentHeaders = await probe.request().allHeaders();
  const oldCdp = await page.context().newCDPSession(page);
  const originalCookies = (await oldCdp.send('Network.getCookies', { urls: [origin + '/'] })).cookies;
  if (!initialSession.user) {
    const raw = originalCookies.find(cookie => cookie.name === '__Host-maps6_session')?.value ?? '';
    const hash = createHash('sha256').update(raw).digest('hex');
    const flags = database(`const rows=await dbClient.sql\`SELECT u.disabled,(s.created_at>=u.password_changed_at) AS password_current,(s.expires_at>clock_timestamp()) AS unexpired,(s.absolute_expires_at>clock_timestamp()) AS absolute_current,(s.revoked_at IS NULL) AS active,(s.token_hash=\${input.hash}) AS token_matches FROM users u LEFT JOIN auth_sessions s ON s.user_id=u.id WHERE u.id=\${input.id} AND u.username=\${input.username}\`; console.log("SMOKE_RESULT="+JSON.stringify(rows));`, { id: userId, hash });
    const manual = await (await fetch(origin + probePath, { headers: { Cookie: originalCookies.map(item => `${item.name}=${item.value}`).join('; ') }, cache: 'no-store' })).json();
    console.log(JSON.stringify({ authenticated: false, requestCookiePresent: Boolean(sentHeaders.cookie?.includes('__Host-maps6_session=')), browserOrigin: await page.evaluate(() => location.origin), manualAuthenticated: Boolean(manual.user), cookieMetadata: originalCookies.map(({name,domain,secure,httpOnly}) => ({name,domain,secure,httpOnly})), sessionFlags: flags }));
    throw new Error('Old release session was not authenticated');
  }
  assert.equal(initialSession.user.id, userId);
  const sessionCookie = originalCookies.find(cookie => cookie.name === '__Host-maps6_session');
  assert.ok(sessionCookie?.secure && sessionCookie?.httpOnly);
  results.push('previous signed release logs into current HTTPS backend with Secure/HttpOnly session');
  shell('input', 'keyevent', '3');
  // LocalStorage is written asynchronously. Establish a durable old-version fixture
  // before testing an installer-driven process replacement.
  await new Promise(resolve => setTimeout(resolve, 6000));
  await device.close(); device = undefined;
  stage = 'old-release-storage-fixture';
  shell('am', 'force-stop', pkg);
  shell('am', 'start', '-n', `${pkg}/.MainActivity`);
  page = await connectPage();
  await page.goto(origin + '/settings');
  await page.getByRole('heading', { name: 'App 通知', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('notification-upgrade-qa')), marker);
  shell('input', 'keyevent', '3');
  await device.close(); device = undefined;
  stage = 'signed-upgrade';
  adbCommand('install', '-r', newApk);
  shell('am', 'start', '-n', `${pkg}/.MainActivity`);
  page = await connectPage();
  await page.goto(origin + '/settings');
  await page.getByRole('heading', { name: 'App 通知', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('notification-upgrade-qa')), marker);
  const currentSession = await page.evaluate(async path => (await (await fetch(path, { cache: 'no-store', credentials: 'include' })).json()), probePath + '-upgraded');
  assert.equal(currentSession.user.id, userId);
  assert.equal(currentSession.user.role, 'viewer');
  assert.match(shell('dumpsys', 'package', pkg), /versionCode=3\b/);
  results.push('same-signature upgrade to 1.0.2 retains WebView data and login');
  await page.goto(origin + '/settings');
  assert.equal(await page.getByRole('heading', { name: '衣夾通知歸屬', exact: true }).count(), 0);
  const denied = await page.evaluate(async () => (await fetch('/api/v1/auth/notifications/preferences', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({enabled:true,dry_enabled:false,weather_enabled:false}),
  })).status);
  assert.equal(denied, 403);
  results.push('viewer does not see ownership administration; missing CSRF is rejected');
  stage = 'release-fcm';
  const card = page.getByRole('region', { name: 'App 通知', exact: true });
  await card.getByText('推播服務已設定', { exact: true }).waitFor();
  await card.getByRole('switch', { name: '啟用此帳號的通知', exact: true }).check();
  await card.getByLabel('自己的衣物已乾', { exact: true }).uncheck();
  await card.getByLabel('適合／不適合戶外晾衣', { exact: true }).uncheck();
  await page.getByRole('heading',{name:'LINE 帳號綁定與通知',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Channel access token',{exact:true}).count(),0);
  assert.equal(await page.getByText('管理員：共用 LINE Bot 設定',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'產生 10 分鐘綁定碼',exact:true}).isEnabled(),true);
  const lineMetadata=await page.evaluate(async()=> (await fetch('/api/v1/auth/line-connection')).json());
  assert.equal(lineMetadata.connection.bot_name,'智慧衣夾');
  assert.equal(lineMetadata.connection.bound,false);
  assert(!JSON.stringify(lineMetadata).includes('encrypted'));
  results.push('signed App shows shared 智慧衣夾 binding UI and no credentials for viewer');
  await card.getByRole('button', { name: '儲存通知偏好', exact: true }).click();
  await card.getByText('通知偏好已儲存。', { exact: true }).waitFor();
  await card.getByRole('button', { name: '啟用這支裝置', exact: true }).click();
  await allowPermission();
  await card.getByText('已綁定目前帳號', { exact: true }).waitFor({ timeout: 60000 });
  const devices = await page.evaluate(async () => (await (await fetch('/api/v1/auth/notifications')).json()).devices);
  assert.equal(devices.length, 1);
  shell('input', 'keyevent', '3');
  const sentStatus = await page.evaluate(async ({ deviceId, expectedUserId }) => {
    const current = await (await fetch('/api/v1/auth/me', { cache: 'no-store', credentials: 'include' })).json();
    if (current.user?.id !== expectedUserId || !current.csrfToken) return 401;
    const response = await fetch('/api/v1/auth/notifications/test', {
      method: 'POST', cache: 'no-store', credentials: 'include',
      headers: { 'X-CSRF-Token': current.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId }),
    });
    return response.status;
  }, { deviceId: devices[0].id, expectedUserId: userId });
  assert.equal(sentStatus, 202);
  let received = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const jobs = database(`const rows=await dbClient.sql\`SELECT o.id,o.status,o.last_error FROM app_notification_outbox o JOIN users u ON u.id=o.user_id WHERE u.id=\${input.id} AND u.username=\${input.username} AND o.kind='test'\`; console.log("SMOKE_RESULT="+JSON.stringify(rows));`, { id: userId });
    if (jobs.some(job => job.status === 'sent' && shell('cmd','notification','list').includes(job.id))) { received = true; break; }
    if (jobs.some(job => job.status === 'failed')) throw new Error('Release notification delivery failed');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert.equal(received, true);
  results.push('signed Release receives one background test notification through production');
  stage = 'vm-message-tool';
  const tool = `/opt/ntnu-iot-tools/send-message --user ${quote(credentials.username)}`;
  let blocked = false;
  try {
    execFileSync('ssh',['-S',socket,host,tool+' --channel both'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});
  } catch (error) { blocked = String(error.stderr).includes('RECIPIENT_NOT_READY'); }
  assert.equal(blocked,true,'Both-channel send must fail closed when LINE is unbound');
  const message = '智慧衣夾雙通道文字測試：LINE 與 App 使用同一段內容。';
  execFileSync('ssh',['-S',socket,host,tool+' --channel app --message '+quote(message)],
    {encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000});
  let customReceived = false;
  for (let attempt=0; attempt<30; attempt++) {
    if (shell('dumpsys','notification','--noredact').includes(message)) { customReceived=true; break; }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.equal(customReceived,true,'Signed App must display the exact VM-supplied text');
  results.push('VM executable checks unbound LINE and sends exact custom text to the signed App');
  shell('am', 'start', '-n', `${pkg}/.MainActivity`);
  await page.evaluate(() => localStorage.removeItem('notification-upgrade-qa'));
  await page.getByRole('button', { name: '登出', exact: true }).first().click();
  await page.waitForURL(/\/login/);
  assert.equal(shell('cmd','notification','list').includes(pkg), false);
  results.push('release logout clears notifications');
  await device.screenshot({ path: '/tmp/opencode/notification-release-smoke.png' });
  console.log(JSON.stringify({ passed: results, realFcmTestMessages: 2, originalAccountsModified: false }, null, 2));
} catch (error) {
  const uiErrors = page ? await page.locator('.ui-note--error').allTextContents().catch(() => []) : [];
  console.error(JSON.stringify({ failedStage: stage, errorType: error.name, message: String(error.message).replaceAll(credentials.password, '<redacted>'), uiErrors }));
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  if (userId) {
    try {
      const cleanup = database(`const removed=await dbClient.sql\`DELETE FROM users WHERE id=\${input.id} AND username=\${input.username} AND role='viewer' RETURNING id\`; console.log("SMOKE_RESULT="+JSON.stringify({removed:removed.length}));`, { id: userId });
      if (cleanup?.removed !== 1) throw new Error('Temporary viewer removal was not confirmed');
      console.log(JSON.stringify({ temporaryViewerRemoved: true }));
    } catch { console.error(JSON.stringify({ cleanupRequired: credentials.username })); process.exitCode = 1; }
  }
  const shutdown = setTimeout(() => process.exit(process.exitCode ?? 0), 5000);
  shutdown.unref();
  if (device) await device.close();
  clearTimeout(shutdown);
}
