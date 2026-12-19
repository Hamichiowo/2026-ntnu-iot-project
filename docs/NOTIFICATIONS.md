# App 通知、LINE Token 與通知歸屬

## 使用方式

1. 在 Web 或 App 的「設定 → App 通知」開啟帳號通知並儲存，選擇乾燥／天氣提醒。
2. 在 Android 1.0.1 以上按「啟用這支裝置」，同意 Android 系統通知權限。
3. 完成裝置綁定後可傳送測試通知。畫面顯示「排入佇列」不等於手機已收到。
4. 管理員在「衣夾通知歸屬」確認實體衣夾的擁有者。未指定帳號不通知；示範衣夾不通知。

通知歸屬只限制推播接收者，**不會把既有共用衣物資料改成多租戶私人資料**。QR 加入裝置不等於證明帳號擁有權，因此歸屬須由管理員確認；伺服器也會重新驗證管理員資格。

更改歸屬會取消尚未送出的舊乾燥通知。只有指定歸屬之後開始的晾衣紀錄才會通知新擁有者，不補發已開始或過去的紀錄。

一般瀏覽器可管理偏好與刪除通知裝置，不會冒充原生推播裝置。每個帳號最多 10 筆通知裝置登記。Token 更新、移除或授權失效後可能需要重新啟用。

通知仍要求對應的登入 Session 有效，沿用既有閒置 8 小時、最長 24 小時的限制，不會為了推播延長資料存取權限。登入到期後須重新登入並啟用裝置；因此長時間未開啟 App 的隔夜／多日晾衣不保證收到提醒。

## 通知觸發與去重

- 乾燥：使用既有 `drying_notices.stage2`，只處理未結束的實體晾衣、最近兩小時的事件，且事件不得早於裝置啟用時間。每筆裝置登記／晾衣紀錄只排入一次。
- 適合晾衣：沿用既有氣象輪詢，沒有新增 App 資料輪詢或另一條 WebSocket。
  - 臺灣時間 08:00–18:00；有效溫濕度的 VPD 至少 1 kPa。
  - 逐時空氣觀測最多 70 分鐘、其他觀測最多 20 分鐘；雨量不論來源都最多 20 分鐘。
  - 過去一小時雨量必須為 0，觀測不得顯示雨／雷／雪。
  - 鄉鎮預報必須連續涵蓋接下來三小時，各區間降雨機率低於 50%；缺值、空缺或過期資料不發送。
  - 同一筆裝置登記每天最多一次。重新登記會取得新的登記世代；這不是跨所有登記世代的每日總額度。
- 測試：每個帳號滾動一分鐘最多三次；限流紀錄不會隨裝置刪除而消失。

## 安全邊界與限制

- 登記、偏好、移除、測試都使用 WebView 既有 REST client、Session cookie 與 CSRF；沒有原生資料 HTTP／MQTT client。
- FCM 是使用者明確選擇的通知專用通道，不承載感測資料同步。只使用 Messaging，不加入 Analytics。
- Firebase auto-init 預設關閉，取得明確裝置授權後才啟用；Android 13+ 需通知權限。
- FCM 採 data-only payload；Android 驗證登入帳號、裝置登記 UUID、事件 UUID 與固定允許路徑。通知文字為通用提醒，不包含衣物名稱或帳號名稱。
- 傳送前在資料庫交易內再次檢查帳號、Session、偏好、歸屬及裝置世代，並持有相關鎖直到有上限的 FCM 提交完成。已提交的通知不會因後續撤銷而被召回。
- 登出／換帳號先等待本機停用通知；異步登入回應以世代隔離，不讓舊回應清掉新帳號的綁定。
- 更換登入 Session、Token 或重新啟用已失效登記會取得新的裝置 UUID，舊佇列不會復活。
- 發送採至少一次提交：網路逾時或提交後 DB 失敗可能重試相同 `event_id`。Android 保留有界的 256 筆事件去重紀錄，**不保證 exactly-once**。
- Android 被強制停止、離線、廠商省電限制或 FCM 調度都可能延遲／阻擋送達。手動開啟 App 後才會恢復被 force-stop 的應用。
- 原生 bridge 的單次憑證與路徑規則見 [`android/NOTIFICATIONS.md`](../android/NOTIFICATIONS.md)。

## LINE Bot Token

「設定 → LINE 通知」讓各帳號綁定自己的收件人。管理員在共用 Bot 設定保存全站唯一的 Messaging API 憑證。

- API 不接受呼叫者指定其他 `user_id`，不回傳已儲存的 Token。
- DB 使用 AES-256-GCM，AAD 區分共用 Token 與 Secret 用途；舊個人憑證仍綁定帳號 ID。網站不把 Token 寫入 localStorage。
- 現已改為共用「智慧衣夾」Bot，憑證僅由管理員設定，一般使用者透過一次性碼綁定自己的收件人。舊個人 Token 資料只保留供遷移／回復。步驟見 [LINE-NOTIFICATIONS.md](LINE-NOTIFICATIONS.md)。
- App 1.0.2 與 LINE 共用乾燥／適合及不適合晾衣文字；舊 App 仍顯示通用提醒，請更新 APK。

## 伺服器設定與保留資料

新增環境變數見 `.env.example`：

- `FCM_PROJECT_ID`：與 Firebase Android 設定及 service account 相同的專案。
- `FCM_CREDENTIALS_DIR`：Git 工作樹外的私有目錄，內含 `service-account.json`，唯讀掛載到 `/run/secrets/fcm`。
- `FCM_TOKEN_ENCRYPTION_KEY`、`LINE_BOT_TOKEN_ENCRYPTION_KEY`：各自獨立的 32-byte、canonical base64 金鑰。

**先備份 DB、原始部署與私有設定。不要重建 PostgreSQL volume，也不要對既有正式 DB 執行管理員 bootstrap。**

可使用 `scripts/configure-notification-secrets.py --env-file /private/deployment.env --credentials-dir /private/fcm --project PROJECT_ID` 補齊缺少的設定；此工具不輸出秘密、不覆寫既有有效金鑰、專案不符或重複定義時拒絕修改。這不會建立專案、修改 IAM、計費或服務帳戶權限。

金鑰須與 DB 一起私下備份。部署或回滾程式碼都不得遺失／隨意輪替金鑰；否則原有加密 Token 無法解密。service account 與 APK 簽署私鑰不得進 Git。

Schema 由正常啟動流程依相依順序建立，對應 migration：

- `021_user_line_bot_tokens.sql`
- `022_app_notifications.sql`
- `023_notification_clip_ownership.sql`

它們不替既有衣夾自動指定擁有者。正式啟用 FCM 前應先在還原的 DB 上驗證啟動與資料保留。

## 驗證指令

```bash
# 無 DB 的後端測試
cd app
bun test

# 獨立 qa/test DB 才可執行（禁止指向正式 DB）
DATABASE_URL="$TEST_DATABASE_URL" bun test tests/line-bot-db.test.ts

# 專案根目錄；安裝 web dependencies，使用 Node 22.22+
node --experimental-transform-types app/tests/notification-bridge.offline.mjs
PYTHONDONTWRITEBYTECODE=1 python3 scripts/test-notification-secrets.py
```

瀏覽器回歸：`app/tests/notification-ui.browser.mjs`，使用隔離 QA API、隨機測試帳密與模擬 native bridge，不發送真實 FCM。

真實 Android 回歸：`app/tests/notification-android.live.mjs`，必須明確設定 `NOTIFICATION_LIVE_QA=1`，只連到 `emulator-5580` 與固定隔離 DB `clothespin-notify-qa-db/qa`。此測試會重設模擬器通知權限、建立 QA 帳號，並對自己的模擬器發送測試／合成乾燥／合成天氣通知，不能當作真實氣象判斷的證據。

兩者透過 `NOTIFICATION_QA_SSH_SOCKET`、`NOTIFICATION_QA_SSH_HOST` 指定已授權的 SSH 連線，密碼不放在測試程式。`PLAYWRIGHT_MODULE` 可指定既有 Playwright 模組路徑；瀏覽器測試可用 `CHROMIUM_EXECUTABLE`，Android 測試需 `ADB_PATH`。測試帳密只在程序記憶體內，不寫入報告。

QA server `app/scripts/notification-qa-server.ts` 有固定 DB 與明確環境開關檢查，禁用 MQTT／氣象採集；啟動時會清除 QA 裝置登記並產生暫時金鑰，因此重啟後須重新啟用模擬器。不要用它作為正式 entrypoint。
