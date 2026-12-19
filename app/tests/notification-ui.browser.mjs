// Isolated QA only. Requires an existing SSH control socket and the disposable QA server.
// PLAYWRIGHT_MODULE may point to a locally installed playwright/index.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const url = process.env.NOTIFICATION_QA_URL ?? 'http://127.0.0.1:4173';
if (new URL(url).hostname !== '127.0.0.1') throw new Error('Browser QA requires a loopback URL');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const ssh = process.env.NOTIFICATION_QA_SSH_SOCKET;
const sshHost = process.env.NOTIFICATION_QA_SSH_HOST;
if (!ssh || !sshHost) throw new Error('An authorized QA SSH control socket and host are required');
const suffix = randomBytes(4).toString('hex');
const credentials = {
  username: `notify-qa-${suffix}`, viewer: `notify-viewer-${suffix}`,
  password: randomBytes(24).toString('base64'), clipName: `QA-${'LongName'.repeat(3)}-${suffix}`,
};
const setup = `
  import {dbClient} from './src/db/client';
  import {bootstrapAdministrator,createUser} from './src/db/repositories/auth.repo';
  const url=new URL(process.env.DATABASE_URL);
  if(url.hostname!=="clothespin-notify-qa-db"||url.pathname!=="/qa")throw Error("Not QA");
  const input=await Bun.stdin.json();
  if(!await dbClient.connect(1))throw Error("DB unavailable");
  await bootstrapAdministrator(input.username,input.password);
  const viewer=await createUser(input.viewer,input.password,"viewer");
  const clips=await dbClient.sql\`INSERT INTO clips(name,is_demo) VALUES (\${input.clipName},false) RETURNING id\`;
  console.log("QA_FIXTURE="+JSON.stringify({clipId:clips[0].id,viewerId:viewer.id}));
  await dbClient.close();`;
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
const output = execFileSync('ssh', ['-S', ssh, sshHost, `docker exec -i clothespin-notify-qa-app bun -e ${quote(setup)}`], {
  input: JSON.stringify(credentials), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000,
});
const fixtureLine = output.split('\n').find(line => line.startsWith('QA_FIXTURE='));
if (!fixtureLine) throw new Error('QA fixture preparation failed');
const fixture = JSON.parse(fixtureLine.slice('QA_FIXTURE='.length));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE });
const results = [];
async function login(page, username) {
  await page.goto(`${url}/settings`);
  await page.getByRole('textbox', { name: '帳號', exact: true }).fill(username);
  await page.locator('input[type="password"]').fill(credentials.password);
  await page.getByRole('button', { name: '安全登入', exact: true }).click();
  await page.waitForURL('**/settings');
  await page.getByRole('heading', { name: 'App 通知', exact: true }).waitFor();
}
async function ownDevices(page) {
  return page.evaluate(async () => (await (await fetch('/api/v1/auth/notifications')).json()).devices);
}
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(() => {
    const state = { enabled: false, userId: undefined, deviceId: undefined, ticket: '', failDisable: false };
    const installationId = crypto.randomUUID();
    const token = `synthetic-ui-qa-token-${crypto.randomUUID()}`;
    const bridge = {
      onmessage: null,
      postMessage(text) {
        const request = JSON.parse(text);
        let success = true;
        if (request.action === 'disable') {
          if (state.failDisable) success = false;
          else { state.enabled = false; state.userId = undefined; state.deviceId = undefined; state.ticket = ''; }
        }
        if (request.action === 'enable') { state.enabled = true; state.ticket = request.id; }
        if (request.action === 'status' && state.enabled) state.ticket = request.id;
        if (request.action === 'bind') {
          success = request.id === state.ticket && state.enabled;
          if (success) { state.userId = request.userId; state.deviceId = request.deviceId; state.ticket = ''; }
        }
        const response = { id: request.id, success, permission: true, enabled: state.enabled,
          installationId, userId: state.userId, deviceId: state.deviceId };
        if ((request.action === 'enable' || request.action === 'status') && state.enabled) response.token = token;
        queueMicrotask(() => bridge.onmessage?.({ data: JSON.stringify(response) }));
      },
    };
    window.ClothespinNotifications = bridge;
    window.__notificationQaNative = state;
  });
  const page = await context.newPage();
  // This harness never dispatches real FCM. Device registrations contain synthetic QA tokens.
  await page.route('**/api/v1/auth/notifications/test', route => route.fulfill({ status: 202, json: { success: true, queued: true } }));
  await login(page, credentials.username);
  const card = page.getByRole('region', { name: 'App 通知', exact: true });
  await card.getByText('推播服務已設定', { exact: true }).waitFor();
  await card.getByRole('switch', { name: '啟用此帳號的通知', exact: true }).check();
  await card.getByRole('button', { name: '儲存通知偏好', exact: true }).click();
  await card.getByText('通知偏好已儲存。', { exact: true }).waitFor();
  await card.getByRole('button', { name: '啟用這支裝置', exact: true }).click();
  await card.getByText('已綁定目前帳號', { exact: true }).waitFor();
  assert.equal((await ownDevices(page)).length, 1);
  results.push('saved account preference, explicit native enable, single-use bind');
  await card.getByRole('button', { name: '傳送測試通知', exact: true }).click();
  await card.getByText('已排入測試通知佇列；是否送達請以手機實際顯示為準。', { exact: true }).waitFor();
  results.push('queued-only delivery wording');

  for (const bothFail of [false, true]) {
    if (bothFail) {
      await card.getByRole('button', { name: '啟用這支裝置', exact: true }).click();
      await card.getByText('已綁定目前帳號', { exact: true }).waitFor();
      await page.evaluate(() => { window.__notificationQaNative.failDisable = true; });
    }
    let failures = 1;
    const ids = [];
    const handler = async route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      ids.push(route.request().url().split('/').at(-1));
      if (failures-- > 0) return route.fulfill({ status: 503, json: { success: false, error: 'Synthetic QA deletion failure' } });
      return route.continue();
    };
    await page.route('**/api/v1/auth/notifications/devices/*', handler);
    await card.getByRole('button', { name: '停用這支裝置', exact: true }).click();
    await card.getByRole('alert').filter({ hasText: '伺服器裝置移除失敗' }).waitFor();
    if (bothFail) {
      assert.match(await card.getByRole('alert').innerText(), /本機停用未確認/);
      await page.evaluate(() => { window.__notificationQaNative.failDisable = false; });
    }
    await card.getByRole('button', { name: '停用這支裝置', exact: true }).click();
    await card.getByText('本機通知已停用，伺服器裝置登記已移除。', { exact: true }).waitFor();
    assert.equal(await card.getByText('無法確認 Android 通知已停用，請重試', { exact: true }).count(), 0);
    assert.equal(ids.length, 2); assert.equal(ids[0], ids[1]);
    assert.equal((await ownDevices(page)).length, 0);
    await page.unroute('**/api/v1/auth/notifications/devices/*', handler);
    results.push(bothFail ? 'native and server failure: explicit dual error, retry succeeds' : 'server deletion failure: retry retains device identity');
  }

  const owners = page.getByRole('region', { name: '衣夾通知歸屬', exact: true });
  await owners.getByRole('combobox', { name: `${credentials.clipName}的通知接收帳號`, exact: true }).selectOption(String(fixture.viewerId));
  page.once('dialog', dialog => dialog.accept());
  await owners.getByRole('button', { name: `確認${credentials.clipName}的通知歸屬`, exact: true }).click();
  await owners.getByText('通知歸屬已更新。', { exact: true }).waitFor();
  results.push('administrator approves explicit clip ownership');
  await page.screenshot({ path: '/tmp/opencode/notification-settings-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 320, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: '/tmp/opencode/notification-settings-mobile.png', fullPage: true });
  results.push('320px layout without horizontal overflow');

  const viewerContext = await browser.newContext();
  const viewer = await viewerContext.newPage();
  let failRead = true;
  await viewer.route('**/api/v1/auth/notifications', route => failRead
    ? route.fulfill({ status: 503, json: { success: false, error: 'Synthetic QA read failure' } }) : route.continue());
  await login(viewer, credentials.viewer);
  const viewerCard = viewer.getByRole('region', { name: 'App 通知', exact: true });
  await viewerCard.getByText('狀態暫時無法讀取', { exact: true }).waitFor();
  assert.equal(await viewerCard.getByRole('button', { name: '儲存通知偏好', exact: true }).isDisabled(), true);
  assert.equal(await viewer.getByRole('heading', { name: '衣夾通知歸屬', exact: true }).count(), 0);
  failRead = false;
  await viewerCard.getByRole('button', { name: '重新整理', exact: true }).click();
  await viewerCard.getByText('推播服務已設定', { exact: true }).waitFor();
  assert.match(await viewerCard.innerText(), new RegExp(credentials.clipName));
  results.push('failed read is not editable; viewer can refresh and only see owned clips');
  console.log(JSON.stringify({ passed: results, realFcmSent: false, screenshots: ['notification-settings-desktop.png', 'notification-settings-mobile.png'] }, null, 2));
} finally {
  await browser.close();
}
