# Android 1.0.0 與網站品牌更新驗收

## 交付版本

- Package：`tw.hamichi.smartclothespin`
- 版本：`1.0.0`（versionCode 1）
- 最低 Android：8.0／API 26；compile／target SDK 35。
- Release 簽章：APK Signature Scheme v2、v3 驗證通過。
- APK SHA-256：`e43d115a29333ec6b6412d24ebefa89c304f56f6489b2d8f6b651e6b9b8d9ab7`。

## 已實測

使用獨立 Android 15 模擬器、隔離測試資料庫與既有網站的編譯產物，沒有將測試衣物或照片寫入正式資料庫。

- [x] Android Java 編譯、Debug／Release 建置、4 項 URL／來源政策單元測試。
- [x] Debug／Release Android Lint 無錯誤。
- [x] 新 Logo、啟動畫面、登入頁、完整手機選單與返回鍵。
- [x] 將舊 localStorage 開發者模式設為關閉，仍可直接使用完整選單；設定頁沒有該開關。
- [x] Android 系統檔案挑選器選取 JPEG，回到 WebView 正常辨識、手動改標籤與儲存。
- [x] 系統相機透過 FileProvider 回傳 JPEG，辨識及移除照片正常。
- [x] 核准清單經原有 Web API 取得，Blob 經本機橋接交給系統儲存選擇器，實際存成可解析的 JSON。
- [x] 跨頁及 WebSocket 自動重連時，觀察到最多 1 條開啟中的應用資料 WebSocket；沒有原生 MQTT 或另一套資料連線。
- [x] 模擬 Session 已達輪替時間，確認 WebView 從 101 握手收到新 Cookie；舊 token 失效後仍可讀取 API、重新載入及保持登入。
- [x] 關閉測試網站後出現原生連線失敗／重試畫面；恢復網站後可重新連線，重新啟動 App 仍保留有效登入。
- [x] viewer 可讀資料，寫入回 403，不能查看其他人的候選照片；完整選單不改變帳號權限。
- [x] 簽署後 Release APK 實際安裝、連上正式 HTTPS 登入頁，原生下載橋接在正式 CSP 下可用。
- [x] Release 使用原網站帳號登入，讀到相同衣物資料，Session Cookie 為 Secure／HttpOnly，登出正常。
- [x] 正式網站左上／登入 Logo 載入正確，favicon 回傳 200、格式 PNG、尺寸 32×32。
- [x] 正式設定頁無開發者模式開關；原有示範資料開關保留；HTML 回應要求快取重新驗證。
- [x] 部署前已備份；部署後衣夾原始資料、晾衣紀錄、衣物與預測模型的筆數未變，衣物辨識模型權重雜湊未變，DB／MQTT／預測等服務保留。

## 程式與安全檢查

- 本機專案後端：165 passed、7 skipped、0 failed。
- 部署版本後端：153 passed、5 skipped、0 failed；包含新增的真實 WebSocket 101 Cookie 回歸測試。
- 網站前端型別檢查與 production build 通過。
- 提供的 Logo 已掃毒未檢出，產生資源時移除附加 metadata；不修改使用者的原始圖片。
- 新增／修改原始碼經 Gitleaks 掃描未檢出機密；APK 不含帳密、API key、Session 或私有簽署金鑰。
- Release `BuildConfig.DEBUG=false`，安裝套件沒有 DEBUGGABLE flag；網路安全設定禁止明文流量，憑證只信任系統 CA。
- App 沒有要求照片庫、儲存空間、相機串流、麥克風或定位權限。除了網路，套件另含 AndroidX 自有的 signature receiver permission。

## 限制與未驗證項目

- 未在使用者的實體手機上測試，廠商相機／檔案選擇器差異仍需實機確認。
- 測試模擬器為 userdebug 系統，系統可能強制提供 WebView inspector；已另行核對 Release 的編譯與 manifest 非除錯設定，不能以模擬器 inspector 存在與否代替量產手機驗收。
- 下載單次上限 16 MiB；App 需要網路，不提供離線同步或推播。
- Java／Shell／Python LSP 在此環境未安裝，改以 Java 編譯、Android Lint、單元測試、Shell 語法檢查與實際操作驗證。Markdown 無配置 LSP。
- 網頁專案仍有未修改檔案的既有靜態分析提示；沒有擴大修改無關頁面。
- 獨立審查代理因服務／模型不可用而未提供結論，不能宣稱已通過獨立安全審查。
- 掃描未檢出並非保證沒有未知風險；Google Play 上架、其他 Android 版本與實體手機仍需另行驗證。
