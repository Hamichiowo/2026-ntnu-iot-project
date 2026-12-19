# 智慧衣夾 Android App

目前版本：1.0.1（versionCode 2）。驗收記錄見 [ANDROID-1.0.1-QA.md](ANDROID-1.0.1-QA.md)；1.0.0 歷史記錄保留在 [ANDROID-QA.md](ANDROID-QA.md)。

## 架構與通訊

App 是可安裝的原生 Android 外殼，內含一個 WebView，開啟既有 HTTPS 網站；不是另一套重寫的資料介面。

```text
Android App 的單一 WebView
  └─ 同一份 Vue 網站
      ├─ 既有 /api/v1 REST：初始載入、操作、匯出
      └─ 既有 /ws：單一即時資料連線
```

- 業務資料仍走既有 REST 與單一 WebSocket，不新增原生資料 HTTP／MQTT client 或背景資料輪詢。
- 1.0.1 新增使用者明確選擇的 FCM 通知通道，以及 Web／App 共用的通知管理 API；僅使用 Firebase Messaging，沒有 Analytics。設定、通知歸屬與限制見 [NOTIFICATIONS.md](NOTIFICATIONS.md)。
- 每個 App 實例只使用網站既有一條資料 WebSocket；同時開啟一般瀏覽器是另一個客戶端，各自仍只有原有的連線，不是 App 內增加平行通道。
- 登入沿用網站的 DB Session、CSRF 與角色權限。WebView 有自己的 Cookie 儲存區，因此首次安裝仍需登入，不直接複製其他瀏覽器的 Cookie。
- App 與 Web 登入後都顯示完整導覽，不再有「開發者模式」開關；舊的瀏覽器顯示偏好不再限制頁面。此調整不放寬 API 權限，也不更改 Android 系統的開發者選項。
- 原有「示範資料」設定保留，仍由伺服器管理並明確標示示範資料。
- 使用提供的衣夾／無線訊號圖片作為 Launcher、啟動畫面、網頁導覽、登入頁及 favicon。圖片經重新編碼移除附加 metadata，未改變原始檔。

## 原生功能

- Android 返回鍵：關閉已開啟的手機選單、回上一頁；首頁或登入頁返回時離開 App。
- 相簿／檔案選擇走系統文件選擇器，拍照交給系統相機，透過僅限相機暫存目錄的 FileProvider 回傳。
- 不申請整個照片庫、儲存空間、相機串流、麥克風或定位權限。相機 App 自己需要的權限仍由 Android 管理。
- 網頁產生的 CSV、JSON 或模型下載，由限來源的本機 WebMessage 通知 Android，讓使用者選擇儲存位置；不另建原生 HTTP client。
- 下載單次上限 16 MiB，超過時提示改用瀏覽器。照片上傳限制仍由既有網站與後端檢查。
- 拍照暫存留在 App 私有快取，Activity 結束時清理；若程序被系統終止，於下一次啟動時清理。使用者選擇儲存的匯出檔不會被刪除。
- 首頁載入失敗時顯示原生重試畫面，不用假資料替代。App 需要網路，不提供離線資料同步。

## 安全設定

- Release 固定使用正式 HTTPS 網址；拒絕不安全內容，不略過 TLS 憑證錯誤。
- 只有設定的同源頁面能留在 WebView；外部 HTTPS 連結交給系統瀏覽器，其他非預期導航阻擋。
- 不使用無來源限制的 `addJavascriptInterface`。檔案與通知橋接只接受可信任來源的主框架訊息；通知註冊另使用單次綁定憑證，並在登出／換帳號前清除綁定。
- 只在 Debug／QA 開啟 WebView 除錯；Release 關閉，並禁止 App 資料備份與裝置移轉。
- APK 不內建帳號密碼、Session、服務帳戶私鑰或簽署私鑰。Firebase 用戶端的公開專案設定／API 識別 key 會編譯進 APK，並不是伺服器服務帳戶憑證；不可宣稱 APK 完全不含 API key。簽署金鑰與密碼另存私有目錄，不可放進 Git 或 APK。
- 需 Android 8.0（API 26）以上及支援所需能力、已更新的 System WebView。這是直接安裝的 APK；Google Play 上架前仍須依當時政策檢查 target SDK、簽署與發布要求。

## 建置

使用 JDK 17、Android SDK Platform 35／Build Tools 35.0.0。Gradle wrapper 固定 8.11.1，Android Gradle Plugin 固定 8.9.2。

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
cd android
./gradlew :app:testQaUnitTest :app:lintQa :app:assembleQa
./gradlew :app:assembleRelease :app:lintRelease
```

先將自己的 Firebase Android 用戶端設定放入已忽略的 `android/app/google-services.json`，不可放入 service account 私鑰。QA／Release package 為 `tw.hamichi.smartclothespin`；Debug 是 `.debug` 後綴，需另有匹配該 package 的 Firebase 設定才能建置。

QA 與 Release 簽章不同，QA 僅供模擬器測試，不可拿來覆蓋使用者的正式 App。

只供隔離模擬器測試的 QA 網址：

```bash
./gradlew :app:assembleQa -PtestServerUrl=http://10.0.2.2:4173/
```

HTTP 僅允許 Debug／QA 的 localhost／127.0.0.1／模擬器主機位址；Release 不受此參數影響，仍固定正式 HTTPS 網站。

### 簽署與更新

Release 建置先產生未簽署 APK。以外部私有金鑰簽署：

```bash
export SMART_CLOTHESPIN_KEYSTORE=/private/path/release.p12
# 由受控環境載入 SMART_CLOTHESPIN_SIGNING_PASSWORD，不要寫在命令列或公開檔案。
./sign-release.sh
```

金鑰 alias 為 `smart-clothespin`。輸出在 `android/artifacts/SmartClothespin.apk`；腳本會驗證簽章並顯示 APK SHA-256，不輸出密碼。

請私下備份同一把金鑰；後續更新必須使用相同 applicationId 與簽章，並增加 versionCode，才能保留已安裝 App 的資料。不要以 Debug 簽章冒充正式 Release。

### 重新產生 Logo

在專案根目錄執行（需要 Pillow）：

```bash
uv run --with pillow python tools/generate-branding.py assets/branding/logo-source.png
```

## WebSocket Session 回歸修正

原有 Hono/Bun WebSocket adapter 在完成 HTTP 101 時沒有帶回認證 middleware 的回應標頭，導致 Session 在重連時輪替、瀏覽器卻收不到新 Cookie。新增的 `app/src/ws/upgrade.ts` 保留原事件資料格式，只將 middleware 標頭交給 Bun 的 `server.upgrade()`，不新增通道或改變登入協定。

回歸測試驗證真正的 101 回應包含 Session／CSRF Cookie；另外以 Android WebView 模擬 Session 到期輪替、等待舊 token 失效後重新載入，確認仍保持登入。
