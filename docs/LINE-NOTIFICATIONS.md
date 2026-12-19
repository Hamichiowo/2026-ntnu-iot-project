# 每帳號 LINE 通知與自有網域

Web 和 Android WebView 共用設定與 API。每個帳號沿用 `user_line_bot_tokens` 的唯一加密 Token，另儲存加密 Channel secret、獨立 webhook UUID 和一位綁定收件人。每個 LINE Bot 僅能對應一個網站帳號；不能讓不同帳號共用同一個 Bot。

App **1.0.2** 與 LINE 使用同一份後端通知文字，三種事件均相同；各通道依自己的授權／開關發送，並非保證同時到達。這裡的手機通知是 FCM App 推播，不是電信 SMS。

## 設定

1. 在網站／App「系統設定 → LINE Bot」儲存自己的 Messaging API Channel access token。
2. 填入同一 Channel 的 32 碼 Channel secret，按「驗證 Token 並儲存 Secret」。
3. 按「設定並驗證 Webhook」。後端會使用該帳號 Token 設定 LINE endpoint，並要求 LINE 發送簽章驗證請求。
4. 在 LINE Developers 開啟 **Use webhook**；關閉官方帳號原本的自動回應，避免重複回覆。
5. 將自己的 Bot 加為好友，在設定頁產生綁定碼，於一對一聊天傳送完整的 `綁定 …` 指令。碼 10 分鐘到期，只能使用一次，勿分享。綁定成功會回覆確認。
6. 回設定頁按「重新整理 LINE 狀態」，選擇通知偏好，再傳送測試通知確認實際收訊。

Token 不包含收件人的 LINE ID，不能只憑 Token 推斷本人；因此綁定步驟不可省略。群組／聊天室不接受綁定，也不發送帳號通知。

## 部署與 Tunnel

在 VM `.env` 設定 `LINE_PUBLIC_ORIGIN=https://iot-web.hamichi.tw`，保留既有 `LINE_BOT_TOKEN_ENCRYPTION_KEY`，不要更換既有加密金鑰。

既有 Tunnel 可指向 VM 的 `http://127.0.0.1:8088`；Tunnel 在其他主機時使用 `http://192.168.1.116:8088`。不需 ngrok，不需公開後端 3000 或另開 Flask 服務。

每帳號網址：`https://iot-web.hamichi.tw/api/v1/integrations/line/webhook/<專屬 UUID>`。
此 POST 路徑由 LINE 原始請求本文的 HMAC-SHA256 簽章驗證，其他帳號 API 仍要求 Session／CSRF。Tunnel／WAF 必須讓 LINE 到達此路徑，不能加互動登入頁或 CAPTCHA。

## 通知規則

- **衣物已乾**：真實衣夾的 stage2 事件、晾衣尚未結束，且管理員已在本次晾衣開始前指定通知歸屬給該帳號。未綁定、未認領、示範、已移除衣夾均不發送。不補發綁定／啟用前的乾燥事件。
- **適合晾衣**：台北時間 08:00–18:00，最新有效氣溫／濕度與近一小時雨量符合既有乾燥條件，且接下來連續三小時預報低降雨機率。
- **不適合晾衣**：相同資料完整性與時段要求下，觀測降雨、預報降雨機率高，或乾燥條件不足。
- 資料過期、缺漏、預報失敗、夜間為「不判斷」，不能當成不適合。天氣各類每日最多一則；排入後仍重查目前判斷與偏好。
- LINE 與 App FCM 的開關獨立。LINE 綁定持續至停用、解除、封鎖 Bot、更換 Token 或帳號停用；不依賴瀏覽器 Session 持續在線。

## 保護與重試

- 簽章驗證在 JSON 解析前進行；驗證目的 Bot ID，收件人由 LINE 的已簽章一對一事件取得，不接受瀏覽器提交任意 LINE ID。
- 綁定碼為 128-bit 隨機值，DB 只存雜湊、到期時間；30 秒內不能重複產生。
- Token／Secret 不回傳前端、不放 localStorage、不寫日誌；LINE 原文與 replyToken 不寫日誌。
- 更換 Token 會刪除舊連線及其待發佇列；重新設定 Secret 亦重設綁定。移除衣夾清除通知歸屬，重新掃 QR 不會復活舊收件人。
- 發送前在交易內重查帳號、綁定、偏好及衣夾歸屬，持鎖至最多 5 秒的 provider 提交。乾燥佇列最長 2 小時、天氣 15 分鐘，最多 5 次嘗試。
- Push 使用穩定 UUID `X-Line-Retry-Key`；只有 2xx 或帶 `x-line-accepted-request-id` 的 409 算接受。不宣稱手機必定收到或 exactly-once；已被 LINE 接受的訊息不能撤回。
- LINE 訊息額度與好友／封鎖狀態仍由 LINE 平台決定。401／403 會停用該連線並顯示錯誤碼。

## 驗證

- `bun test`：簽章原始位元組、大小限制、回覆去重、push retry key、天氣三態。
- `TEST_DATABASE_URL` 與 `DATABASE_URL` 必須同指一次性 qa/test DB，執行 `bun test tests/line-delivery-db.test.ts tests/line-bot-db.test.ts tests/auth-db.test.ts`。認證測試含固定帳號名稱，每輪使用新 DB。
- `app/tests/line-ui.browser.mjs`：隔離 QA 站台的實際登入／手機版面；LINE provider 回應明確使用模擬，不能當成實際送達證明。
