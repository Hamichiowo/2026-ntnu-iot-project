// QA only: real local Web/DB login and rendering; LINE provider responses are synthetic.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const origin = process.env.LINE_QA_ORIGIN ?? 'http://127.0.0.1:4174';
if (new URL(origin).hostname !== '127.0.0.1') throw Error('Loopback QA origin required');
const credentials = JSON.parse(await readFile(process.env.LINE_QA_LOGIN_FILE, 'utf8'));
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
let connection = null, failRead = false;
await page.route('**/api/v1/auth/line-connection**', async route => {
  const request = route.request(), path = new URL(request.url()).pathname;
  if (request.method()==='GET' && failRead) return route.fulfill({ status:503,json:{error:'Synthetic QA read failure'} });
  if (path.endsWith('/binding-code')) return route.fulfill({ json:{ command:'綁定 '+'A'.repeat(32),expires_at:new Date(Date.now()+600000).toISOString() } });
  if (path.endsWith('/test')) return route.fulfill({ status:202,json:{queued:true} });
  if (request.method()==='PUT' && !path.endsWith('/preferences')) {
    assert.equal(request.postDataJSON().secret, 'a'.repeat(32));
    connection = {id:'11111111-1111-4111-8111-111111111111',bot_name:'Synthetic UI QA Bot',bound:false,bound_at:null,
      webhook_verified_at:null,enabled:false,dry_enabled:true,weather_enabled:true,last_error:null};
  } else if (path.endsWith('/webhook')) connection.webhook_verified_at = new Date().toISOString();
  else if (path.endsWith('/preferences')) Object.assign(connection,request.postDataJSON());
  else if (request.method()==='DELETE') connection=null;
  return route.fulfill({ json:{connection} });
});
try {
  await page.goto(origin+'/settings');
  await page.getByRole('textbox',{name:'帳號',exact:true}).fill(credentials.username);
  await page.locator('input[type=password]').fill(credentials.password);
  await page.getByRole('button',{name:'安全登入',exact:true}).click();
  await page.waitForURL('**/settings');
  await page.getByLabel('Channel access token',{exact:true}).fill('synthetic-qa-token-not-a-real-line-credential');
  await page.getByRole('button',{name:'儲存 Token',exact:true}).click();
  await page.getByLabel('Channel secret（LINE Developers → Basic settings）').fill('a'.repeat(32));
  await page.getByRole('button',{name:'驗證 Token 並儲存 Secret',exact:true}).click();
  await page.getByRole('button',{name:'設定並驗證 Webhook',exact:true}).click();
  await page.getByText('Webhook 已設定並通過 LINE 簽章驗證。',{exact:true}).waitFor();
  await page.getByRole('button',{name:'產生 10 分鐘綁定碼',exact:true}).click();
  await page.locator('.binding').waitFor();
  for (const width of [320,390,1280]) {
    await page.setViewportSize({width,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`LINE panel overflow at ${width}`);
  }
  connection.bound=true; connection.enabled=true; connection.bound_at=new Date().toISOString();
  await page.getByRole('button',{name:'重新整理 LINE 狀態',exact:true}).click();
  await page.getByRole('button',{name:'傳送 LINE 測試通知',exact:true}).click();
  await page.getByText('已排入發送佇列，請到 LINE 確認實際收到。',{exact:true}).waitFor();
  await page.getByRole('checkbox',{name:'衣物已乾',exact:true}).uncheck();
  await page.getByRole('button',{name:'儲存 LINE 通知偏好',exact:true}).click();
  await page.getByText('LINE 通知偏好已儲存。',{exact:true}).waitFor();
  assert.equal(connection.dry_enabled,false);
  failRead=true;
  await page.getByRole('button',{name:'重新整理 LINE 狀態',exact:true}).click();
  await page.getByText('Synthetic QA read failure',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'儲存 LINE 通知偏好',exact:true}).count(),0);
  failRead=false;
  await page.getByRole('button',{name:'重新整理 LINE 狀態',exact:true}).click();
  await page.goto(origin+'/start');
  await page.getByRole('button',{name:/衣夾-02/}).click();
  await page.getByRole('button',{name:'下一步',exact:true}).click();
  await page.getByRole('button',{name:/不指定衣物（通用估計）/}).click();
  await page.getByRole('button',{name:'下一步',exact:true}).click();
  await page.getByRole('button',{name:'開始晾衣',exact:true}).click();
  await page.waitForURL(origin+'/');
  await page.goto(origin+'/');
  await page.getByRole('link',{name:'新增衣夾',exact:true}).waitFor();
  for (const width of [320,390,1280]) {
    await page.setViewportSize({width,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`Overview overflow at ${width}`);
    await page.screenshot({path:`/tmp/opencode/clothespin-overview-${width}.png`,fullPage:true});
  }
  await page.getByRole('link',{name:'新增衣夾',exact:true}).click();
  await page.getByRole('heading',{name:'新增衣夾',exact:true}).waitFor();
  await page.goto(origin+'/simple');
  await page.waitForURL(origin+'/');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:['LINE setup/binding/preferences UI (mock provider)','failed read blocks overwriting settings',
    '320/390/1280px LINE panel and new overview','QR entry and legacy route redirect'],realLineDeliveryTested:false}));
} finally { await browser.close(); }
