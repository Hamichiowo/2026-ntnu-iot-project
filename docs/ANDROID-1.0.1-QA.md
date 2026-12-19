# Android 1.0.1 通知整合驗收

Package：`tw.hamichi.smartclothespin`，versionCode 2，最低 API 26、target／compile API 35。

本文件區分已完成的隔離測試與正式發布驗證；不把 Firebase validate-only 或 HTTP 202 當作實際送達。

## 已完成的隔離驗證

- [x] Android QA／Release 編譯；23 項原生政策與狀態單元測試通過。
- [x] QA Android Lint 無錯誤；Release 不套用 QA 的 localhost 明文規則。
- [x] Web 型別檢查與 production build。
- [x] 真實 PostgreSQL 帳號／通知邊界測試：8 項、61 個斷言通過。
- [x] migration 023 在隔離 DB 重複執行，無自動歸屬、無重複 constraint 錯誤。
- [x] 實際前端模組離線測試：單次 bind ID、串行註冊、停用中斷、帳號切換屏障、舊 401／me 回應隔離與登出順序。
- [x] Chromium 實際畫面與 API：偏好儲存、明確啟用、管理員歸屬確認、viewer 無管理面板、讀取失敗時不可覆寫預設值。
- [x] 模擬原生／伺服器移除失敗後重試，確認保留同一個裝置 ID，成功後清除錯誤提示。
- [x] 320px 設定畫面無水平溢出；長衣夾名稱可換行。
- [x] Google APIs API 35 模擬器：拒絕系統通知權限不註冊裝置；同意後取得真實 FCM Token 並綁定。
- [x] App 按 Home 進入背景後，實際收到 FCM 測試通知；點擊通知回到允許的 App 路徑。
- [x] 同一模擬器實際收到受控的乾燥／天氣事件通知；重複排入同一事件不重複建立 outbox。展開 Android 通知群組後分別點擊乾燥／天氣通知，導向有效頁面；同綁定同步保留未讀提醒。
- [x] 登出清除本機通知，已撤銷 Session 呼叫測試 API 回 401。
- [x] 獨立審查指出的發送授權競態、裝置世代復活、鎖定順序死鎖與帳號切換回應問題已修補；仍需將後續變更納入發佈前檢查。

所有通知發送只對自己的測試模擬器；沒有修改學校 Firebase 專案的 IAM、計費、帳號或 API 權限，沒有加入 Analytics。

乾燥／天氣事件由隔離 DB 人工建立，用於驗證通知管線；不是正式衣物已乾或真實天氣適合晾衣的證據。感測／天氣觸發條件另由單元測試驗證。

## 正式發布驗證

- [x] 正式 DB 備份還原到隔離環境，新架構 schema 重複初始化後，10 張既有表的筆數與原欄位資料指紋一致；沒有自動建立衣夾歸屬。
- [x] 外部 `predictor_models` volume 另行備份並驗證 SHA-256；衣物辨識 model.json／weights.bin／metadata.json 與正式站相同，權重 SHA-256 維持 `306a4c576a2036b9118e0429715d0147dc0cf75dc46b630f4cec4c0c801257ad`。
- [x] 使用原私有簽章簽署 1.0.1，v2／v3 驗證通過；與 1.0.0 憑證相同，覆蓋更新後 WebView 儲存資料與 Session 保留。
- [x] 正式簽署 APK 透過正式 HTTPS 收到一則背景測試通知；viewer 無管理歸屬面板、缺 CSRF 回 403、登出清除通知，暫時 viewer 測試帳號已刪除。
- [x] 正式 HTTPS 與 Session 回歸；App／Web 正常啟動、資料與模型筆數保持一致。MQTT 內網與公開 TLS 可認證／訂閱，匿名連線被拒絕；DB、MQTT、predictor 與掃描服務未重啟。
- [x] 比對部署前後環境並保留既有 OTA 主機／埠覆寫；新增回歸測試。
- [x] 新增提交歷史與完整來源樹經 Gitleaks 掃描未檢出機密；PR #43 已更新，`app-and-web` CI 通過。
- [x] [Android 1.0.1 Release](https://github.com/Hamichiowo/2026-ntnu-iot-project/releases/tag/android-v1.0.1) 已發布 APK 與 SHA-256；從 GitHub 重新下載的 APK、簽署原檔及 Windows Downloads 複本雜湊一致。

PR：[HankChao/2026-ntnu-iot-project#43](https://github.com/HankChao/2026-ntnu-iot-project/pull/43)，仍待審核，未自動合併。

## 可重跑測試

見 [NOTIFICATIONS.md](NOTIFICATIONS.md) 的測試指令、隔離 DB 防護與 QA 環境參數。

- `app/tests/notification-bridge.offline.mjs`：不發出網路請求。
- `app/tests/notification-ui.browser.mjs`：使用真實 QA API、模擬原生橋接，測試通知 API 由測試攔截，不發送 FCM。
- `app/tests/notification-android.live.mjs`：明確 opt-in 後才會發送真實 FCM，限定已啟動的 `emulator-5580`。
- `scripts/test-notification-secrets.py`：設定補齊、金鑰保留、專案不符與重複設定拒絕，共 5 項測試。
- `app/tests/notification-release.smoke.mjs`：明確 opt-in 後才建立暫時 production viewer，驗證原簽章覆蓋更新與一則通知，最後刪除該帳號；不更改既有帳號或密碼。

## 已知限制

- 尚未在使用者的實體手機驗證；廠商省電與 Google Play services 狀態可能影響送達。
- UIAutomator 自動化控制連線曾在收尾卡住；現改用有上限的 ADB 原生控件操作，並有整體與關閉期限。修正後完整 live 測試正常結束。
- FCM 已接受的訊息無法召回，提交可能至少一次；本機去重是有界快取，不能保證 exactly-once。
- 此模擬器是 userdebug；Release 關閉 debuggable 不代表 userdebug 系統絕不提供 inspector。
- 後端完整 TypeScript 檢查仍有既有的 8 項錯誤（weather nullability、bus 測試及跨 web 檔案 include），不宣稱全專案 typecheck 全綠。
