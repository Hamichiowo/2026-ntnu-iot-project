// Isolated QA only. Real viewer login, API permissions, binding code and responsive UI.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium }=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const origin=process.env.LINE_QA_ORIGIN ?? 'http://127.0.0.1:4176';
if (new URL(origin).hostname!=='127.0.0.1') throw Error('Loopback QA required');
const credentials=JSON.parse(await readFile(process.env.LINE_QA_LOGIN_FILE,'utf8'));
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/settings');
  await page.getByRole('textbox',{name:'帳號',exact:true}).fill(credentials.username);
  await page.locator('input[type=password]').fill(credentials.password);
  await page.getByRole('button',{name:'安全登入',exact:true}).click();
  await page.getByRole('heading',{name:'LINE 帳號綁定與通知',exact:true}).waitFor();
  await page.getByRole('button',{name:'產生 10 分鐘綁定碼',exact:true}).click();
  await page.locator('.binding').waitFor();
  assert.match(await page.locator('.binding').textContent(),/^綁定 [A-F0-9]{32}$/);
  assert.equal(await page.getByLabel('Channel access token',{exact:true}).count(),0);
  assert.equal(await page.getByText('管理員：共用 LINE Bot 設定',{exact:true}).count(),0);
  const response=await page.request.get(origin+'/api/v1/auth/line-bot-token');
  assert.equal(response.status(),403);
  const data=await (await page.request.get(origin+'/api/v1/auth/line-connection')).json();
  assert.equal(data.connection.bound,false);
  assert.equal(data.connection.bot_name,'智慧衣夾');
  assert(!JSON.stringify(data).includes('encrypted'));
  assert.equal(await page.getByRole('link',{name:'加入 LINE Bot 好友',exact:true}).getAttribute('href'),'https://line.me/R/ti/p/%40test');
  for (const width of [320,390,1280]) {
    await page.setViewportSize({width,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  // A failed status read must not leave editable stale preferences.
  await page.route('**/api/v1/auth/line-connection',route=>route.fulfill({status:503,json:{error:'QA unavailable'}}));
  await page.getByRole('button',{name:'重新整理 LINE 狀態',exact:true}).click();
  await page.getByText('QA unavailable',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'產生 10 分鐘綁定碼',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:['viewer needs no Token/Secret','real binding code issuance','shared credentials denied to viewer',
    'friend link','320/390/1280px layout','failed reads block actions'],realLineDeliveryTested:false}));
} finally {await browser.close();}
