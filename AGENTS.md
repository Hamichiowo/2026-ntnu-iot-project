# 智慧衣夾（2026 NTNU IoT）開發指南

ESP32 智慧衣夾 → MQTT → 後端加上收到時間 → PostgreSQL → 網頁。以 [MAPS-server](https://github.com/soraimahiro/MAPS-server) 為基礎，原本的 MAPS 空氣盒子功能也保留在同一個系統裡。

使用者偏好：**用繁體中文回覆**。

## 本分支整合差異（優先於下方 upstream 歷史說明）

- 已整合 #44／#46 的 QR 新增衣夾、天空總覽與未指定衣物手動晾衣；`/simple` 轉址至 `/`。
- 保留 Android／Web 共用完整導覽，不使用開發者模式、localStorage 路由門檻或天空預覽選單；示範內容依伺服器 `demo_data`，寫入仍受帳號角色限制。
- QR 新增衣夾不等於通知歸屬；推播歸屬仍由管理員指定。
- LINE 共用「智慧衣夾」Bot：管理員設定 DB 加密 Token／Secret，全站單一 webhook；每帳號透過一次性綁定碼綁定一位 LINE 收件人，同一 LINE 收件人不能跨帳號重複綁定。一般使用者不提供或取得 Bot 憑證。乾燥依衣夾通知歸屬；天氣區分適合、不適合及資料不足，後者不通知。不可在程式、日誌、Git 放 Token、Secret、replyToken 或訊息內容。

## 架構

| 目錄 | 內容 |
| --- | --- |
| `app/` | 後端：Bun + Hono + `Bun.sql`（PostgreSQL）+ mqtt.js。入口 `app/src/index.ts`（啟動服務），Hono app 在 `app.ts`。分層：routes → services → repositories，詳見下方「後端分層」 |
| `app/src/routes/` | 薄路由層，`index.ts` 統一掛在 `/api/v1`：`clothes.route.ts`（latest／history／export／airboxes）、`clips.route.ts`、`garments.route.ts`、`sessions.route.ts`（含 `/clothes/demo/reset`）、`prediction.route.ts`（預測服務狀態、重新訓練）、`notices.route.ts`（自動判斷乾燥的通知）、`firmware.route.ts`、`devices.route.ts`（空氣盒子、指令、讀值、backfill）、`weather.route.ts`、`settings.route.ts`、`auth.route.ts` |
| `app/src/middleware/` | `error.ts`（全域 `app.onError`：`HttpError` → 400／404／409，其他 → 503，訊息由 `unavailable('…')` 指定）、`auth.ts`（session、Basic Auth、OTA token 白名單、`/ws`） |
| `app/src/lib/` | `errors.ts`（`HttpError`、`DbUnavailableError`、`mapConstraint`）、`validation.ts`（`isUuid`、`jsonBody`、`parseTimeRange`、`includeDemo`）、`event-bus.ts` |
| `app/src/db/` | `client.ts`（連線、`requireSql(part)`：沒連線或表還沒建好就丟 `DbUnavailableError`）；`schema/`（所有 `ensure*Schema()`，`ensureAllSchemas()` 依相依順序執行）；`repositories/`（純 SQL，不碰 HTTP：`devices`、`sensors`、`clothes-raw`、`clips`（含 `clipIdForDevice`、分壓電阻、重量校正）、`garments`、`sessions`、`firmware`、`weather`、`settings`、`prediction`（預測服務的表、衣物乾重）、`notices`（`drying_notices`）） |
| `app/src/services/clothes/` | 衣夾：`validation.ts`（MQTT 內容檢查）、`topics.ts`（topic 與裝置 id）、`ingest.service.ts`、`raw.service.ts`（空氣盒子對應、CSV）、`drying.service.ts`／`drying.validation.ts`（衣夾設定、衣物庫、晾衣）、`prediction.ts`（起始估計）、`livePrediction.ts`（即時預測的 `live`、狀態、重新訓練）、`dryWeight.ts`（衣物乾重）、`weight.ts`／`resistance.ts`（重量公克、布料電阻換算）、`demo.service.ts`（示範資料內容、`make seed`、重設）、`firmware.service.ts` |
| `predictor/` | 選用的乾燥預測服務（Python 3.13 + uv）：每 60 秒標註、訓練、預測，寫回 PostgreSQL。compose `profiles: [predict]`。演算法 import `clothes_predict/src/clothes_predict`。說明在 `docs/PREDICTION.md` |
| `clothes_predict/` | 預測實驗（scripts、out）與演算法核心（`src/clothes_predict`：EKF、特徵、標註規則、換算），`predictor/` 用 uv path 依賴共用同一份 |
| `app/src/services/weather/` | 中央氣象署：`cwa.client.ts`（觀測抓取、解析、快取）、`forecast.client.ts`（鄉鎮預報）、`observations.ts`（換站紀錄 `stationAt`、CSV 配對 `attachOutdoor`）、`poller.ts`（每 5 分鐘檢查一次，存固定測站約每 10 分鐘一筆的觀測）、`codis.ts`（CODiS 逐時 CSV 解析）。表在 `db/repositories/weather.repo.ts`，API 在 `routes/weather.route.ts` |
| `app/src/services/settings.service.ts` | 全站設定 `app_settings`（key → JSON，白名單在 `SETTING_DEFS`） |
| `app/src/services/mqtt/subscriber.ts` | 訂閱 `MAPS/+/sensor`、`MAPS/+/status`、`MAPS/+/online`、`clothes/+/raw`、`clothes/+/fw` |
| `app/tests/` | `bun test`，不需要資料庫（沒資料庫時應該回 503） |
| `db/init.sql`、`db/migrations/` | MAPS 的資料表；衣夾的表（`clothes_raw`、`clips`、`garments`、`drying_sessions`、`app_settings`…）由 `app/src/db/schema/` 的 `ensure*Schema()` 在啟動時自動建立 |
| `web/` | 前端：Vue 3 + Vite + Chart.js，用 nginx 提供，`/api` 和 `/ws` 轉到 app |
| `docs/REALTIME.md` | **通訊規則與 `/ws` 訊息格式**：初始載入／歷史／匯出／寫入走 REST，即時更新走全站唯一一條 `/ws`（`web/src/realtime/wsClient.ts`），不輪詢、不用 SSE |
| `docs/DRY-DETECTION.md` | **自動判斷乾燥（兩階段）與自動開始／結束**：判斷規則、門檻依據、10 場資料的驗證結果（`clothes_predict/scripts/dry_detection.py`）；實作在 `app/src/services/clothes/dryDetection.ts`（純函式）、`dryWatch.ts` |
| `firmware/esp32-s3/` | ESP-IDF 6.1 韌體：定時發佈原始值（兩次之間深度睡眠），可遠端更新（OTA）。**只訂閱 `<topic>/ota`，沒有歸零或校正功能** |
| `mosquitto/` | MQTT broker 設定；`conf.d/`、`certs/` 給選用的 8883 TLS（`scripts/setup.sh tls`） |
| `scripts/setup.sh`、`setup.ps1` | 建立 `.env`、產生密碼、印出裝置設定、TLS、`check` 檢查被拒絕的裝置。說明在 `docs/MQTT.md` |
| `tools/` | 整合測試（`smoke_*.py`，設定只讀 `tools/config.json`）與 MQTT/設定頁驗證工具，見 `tools/README.md` |

### MQTT 約定（衣夾）
- 每支衣夾有自己的裝置 id（ESP32 的 Wi-Fi MAC，12 碼大寫十六進位，例如 `FC012CD245E0`），topic 由 id 組成：`clothes/<id>/raw`（資料）、`clothes/<id>/ota`（更新指令）、`clothes/<id>/fw`（韌體回報）。
- 後端用萬用字元訂閱，伺服器不用先知道衣夾的 id，但**新衣夾要掃 QR 貼紙認領才會加入**（`services/clothes/claims.service.ts`、`routes/claims.route.ts`）：還沒認領的 id 只記在 `unclaimed_devices`（第一筆訊息送一次 `drying_changed`，`entity: 'clip'`、`id: null`），**讀值不存**。認領碼 = HMAC-SHA256(`clip_claim_secret.secret`, device id) 取 8 碼（不含 0/O/1/I），不用每支存、也不用寫進韌體；換一個資料庫認領碼就不同。設備頁「新增衣夾」印貼紙（QR 內容是印的那個網址的 `/claim?d=<id>&c=<碼>`，`web/src/utils/claimQr.ts`，用 `uqr` 產生），掃描後登入、在 `/claim`（`views/ClaimView.vue`）按新增。認領時接手還沒有裝置的衣夾-01（新資料庫），不然新增一支 `衣夾-NN` 或用填的名稱（`clips.repo.ts` 的 `claimDevice`）。總覽（首頁）右上有「＋ 新增衣夾」（`/claim` 沒帶參數：提示用手機相機掃 QR，掃不到再輸入編號和認領碼）。新增一定由帳號主動掃描或輸入，總覽不會跳「發現新衣夾」；還沒新增的衣夾只列在設備頁（`composables/useUnclaimed.ts`），用來印貼紙。實體衣夾可以在衣夾頁或設備頁「移除」：只設 `clips.removed_at`（清單不再顯示、裝置回到未新增），讀值、晾衣紀錄、校正都保留，正在晾衣時不能移除；再掃同一支的 QR 會把原本的衣夾連同紀錄找回來。已經有 `device_id` 的衣夾不受影響。
- `clothes/<id>/raw` **約每分鐘一筆**（有人碰衣夾時每 10 秒），QoS 1，`retain=false`；兩次回報之間 ESP32 深度睡眠，`hx711_raw` 是 10 次讀值的中位數
- 超過 3 分鐘沒收到才算資料中斷：後端 `CLIP_STALE_MS`，`/latest` 會回 `stale` 與 `stale_after_ms`，前端照這個值顯示，不要自己寫死秒數
- 內容 `{"hx711_raw":int|null,"ads1115_raw":int|null,"touch_raw":int|null}`，只接受這三個欄位；讀取失敗傳 `null`
- ESP32 不傳時間，**時間由後端收到訊息時加上**（UTC）
- retained 訊息要拒絕，避免舊資料被當成新的
- 韌體更新用另外兩個 topic，不影響上面三個欄位的約定：
  - `clothes/<id>/ota`：後端留給衣夾的 retained 指令 `{"sha","size","port","path"}`；衣夾醒來回報後才會讀到。取消或完成時後端用空的 retained 訊息清掉。
  - `clothes/<id>/fw`：衣夾回報 `{"version","sha","state":"running"|"downloading"|"failed","progress","target","detail"}`；`running` 是 retained。
  - 判斷「衣夾跑的是不是這個韌體」用映像檔裡的 ELF SHA-256（`sha`），不是版本字串。
- 舊韌體（0.5.0 之前）所有衣夾共用一個 topic。只有還有這種衣夾要更新時才在 `.env` 設 `CLOTHES_MQTT_TOPIC=clothes/raw`，後端會多訂閱它和它的 `/ota`、`/fw`，資料算在第一支實體衣夾；平常不要設。

### 衣夾 API（`/api/v1/clothes`）
- 原始資料：`GET /latest`、`GET /history?start&end&limit`（最多 7 天，長範圍取平均 `bucket_seconds`）、`GET /export?start&end`（CSV，最多 7 天）、`GET /airboxes`。都可以帶 `?clip=`（預設 `c1`）或 `?airbox=`。
- 配對的空氣盒子：`?airbox=` → `clips.airbox_id` → `CLOTHES_AIRBOX_ID` → 最近回報的盒子。`/airboxes` 的 `default_id` 就是這支衣夾實際用的盒子。
- **ID 與名稱**：衣夾、衣物、晾衣的 id 都是 PostgreSQL 產生的 UUID（`gen_random_uuid()`），程式不自己產生 id，人只填名稱。路徑上的 id 不是 UUID 回 404，body 裡的回 400。
  - 名稱在真資料之間不能重複、在示範資料之間也不能重複（真的和示範的可以同名），忽略大小寫和頭尾空白，存的時候會先 trim。重複回 409。
  - 空氣盒子的 id 維持 MAC（盒子用它發 MQTT），但名稱 `display_name` 也不能重複。
- 衣夾設定：`GET /clips`、`PATCH /clips/:id`（`name`、`airbox_id`、`predict_method`、`clip_weight_g`）、`DELETE /clips/:id`（只能刪示範衣夾）。`clips.device_id` 是衣夾的裝置 id；API 回的 `topic`、`online`、`last_reading`、`latest`（最新一筆讀值）都是每支衣夾各自的。`clothes_raw.clip_id` 記每筆讀值是哪支衣夾的，`/latest`、`/history`、`/export` 用 `?clip=` 選衣夾（預設第一支實體衣夾）。
- 電阻換算（`resistance.ts`，表 `clip_dividers`）：衣夾照樣只送 ADS1115 原始計數，換成歐姆時用「分壓電阻」和「開路讀值」（兩電極之間什麼都沒夾時的讀值）。`Rx = (R ∥ R_in) · count / (open − count)`，`R_in` 是 ADS1115 的輸入阻抗（6.6 MΩ）；讀值超過開路的 97% 算開路，顯示「> 上限」。每筆設定有生效時間 `since`，舊資料用當時的電阻換算。`/clips` 回 `dividers`；`POST /clips/:id/dividers`（`divider_ohm`、`open_count`、`since`，只限實體衣夾）、`DELETE /clips/:id/dividers/:dividerId`。CSV 只有原始計數，不匯出歐姆。前端的同一份公式在 `web/src/utils/resistance.ts`，兩邊要一致。
- 重量換算（`weight.ts`，表 `clip_scales`）：衣夾只送 HX711 原始計數，換成公克用「空勾讀值」`tare_count`（什麼都沒掛時的讀值）和「每克讀值」`counts_per_gram`：`重量 g = (hx711_raw − tare_count) / counts_per_gram`（可以是負的係數，不能是 0）。跟電阻一樣每筆有 `since`。`/clips` 回 `scales`；`POST /clips/:id/scales`（`tare_count`、`counts_per_gram`、`since`，只限實體衣夾）、`DELETE /clips/:id/scales/:scaleId`。CSV 只有原始計數，不匯出公克。前端公式在 `web/src/utils/weight.ts`，兩邊要一致；示範衣夾用 `demoScales()`（每克 393.2）。
- **兩個公式的說明、推導和衣夾-01 的校正數值（2026-11-25：空勾 105836、每克 393.2）在 `docs/SENSOR-FORMULAS.md`**，改公式時一起更新。
- 衣物庫：`GET/POST /garments`（可帶 `is_demo`；列表有 `dry_count`、`session_count`、`busy`）、`PATCH /garments/:id`、`DELETE /garments/:id`（只要還有任何晾衣，含晾衣中，就回 409，要先刪除紀錄或移到其他衣物）。
- 晾衣：`GET /sessions/active`、`POST /sessions`（手動開始，`garment_id` 或新的 `garment` 最多給一個，都不給 = 未指定衣物：實體衣夾沒有起始估計，示範衣夾用預設材質（棉）的起始估計當示範曲線長度，也照樣有 `demo_seed`）。開始晾衣頁最上面就是「不指定衣物」並預設選它，再點一次已選的衣物也會回到不指定、`PATCH /sessions/:id/garment`、`POST /sessions/:id/end`（`dry`／`early`／`cancel`，cancel 會刪掉）、`GET /sessions?start&end&limit`（已結束的紀錄和 `total`）。
- 單筆紀錄：`GET /sessions/:id`（晾衣中或已結束）、`PATCH /sessions/:id`（只限已結束：`garment_id`、`started_at`、`ended_at`；衣物要同為真/示範，時間要開始早於結束、不晚於現在、最長 48 小時，`dry` 紀錄重算 `actual_min`，`predicted_min` 保留當時的值）、`DELETE /sessions/:id`（只限已結束；晾衣中用 end `cancel`）。
- **自動判斷乾燥**（`dryDetection.ts` 純函式、`dryWatch.ts` 執行，規則見 `docs/DRY-DETECTION.md`）：每筆實體衣夾讀值存好後（事件匯流排 `clothes_raw`）檢查那支衣夾，不在記憶體存狀態。
  - 沒在晾：確認掛上濕衣服（掛上後 40 分鐘）就建立晾衣，開始時間回推到掛上那一分鐘，`garment_id`、`predicted_min` 是 `NULL`（**未指定衣物**；migration 018 移除 `drying_sessions_garment_real_only` 後示範衣夾手動開始也可以不選衣物）；`clips.auto_last_event_at` 記下處理過的掛上，刪掉的晾衣不會再被建回來。選衣物走原本的 `PATCH /sessions/:id/garment`（會補上起始估計）。
  - 晾衣中：第 1／2 階段第一次成立時寫 `drying_sessions.stage1_at`／`stage2_at`；收下或換掛下一件濕衣服時自動結束（過了第 1 階段是 `dry`，否則 `early`）。
  - 通知存在 `drying_notices`（`auto_start`、`stage1`、`stage2`、`auto_end`，每場每種一則）：`GET /notices?unread=1`（新的在前，最多 50）、`POST /notices/:id/read`、`POST /notices/read-all`。總覽的提醒列把未讀通知排在最前面。
  - 確認中：掛上後還沒滿 40 分鐘（還不知道是濕是乾）時，`clips.pending_hang_at` 記下掛上的時間（`findPendingHang`），`GET /clips` 每支衣夾都有這個欄位，首頁（總覽）顯示「偵測到掛上衣服，確認中」；確認了（建立晾衣或判斷是乾衣服）、40 分鐘內又拿走（重量回到掛上前 `HANG_JUMP` 以內）或衣夾正在晾衣時清成 `NULL`，改了會送 `drying_changed`（`entity: 'clip'`）。欄位由 `ensureDetectionSchema()` 建立（migration 017）。
  - 只判斷有重量校正（`clip_scales`）的實體衣夾。改門檻要 `dryDetection.ts` 和 `clothes_predict/scripts/dry_detection.py` 一起改，`app/tests/dryDetection.test.ts` 用 `clothes_predict/data` 的 10 場資料比對兩邊的觸發時間。表由 `ensureDetectionSchema()` 建立（migration 016）。
- 起始估計（`prediction.ts`）：這件衣物過去 `dry` 紀錄的平均，沒有紀錄用材質預設值 `BASE_MINUTES`（要和 `web/src/constants/garments.ts` 一致）。開始晾衣時存成 `predicted_min`，也是即時預測的後備。
- 即時預測（`livePrediction.ts`，詳見 `docs/PREDICTION.md`）：
  - Python 預測服務（`predictor/`）寫 `session_predictions`、`session_labels`、`predict_models`、`predictor_status`，以及 `predictor_requests` 的 `started_at`/`done_at`/`result`；**表由 app 的 `ensurePredictionSchema()`（`db/schema/prediction.schema.ts`）建立**（migration 014），predictor 不建表、只寫這些、不碰示範資料。
  - 晾衣中的紀錄多 `live: {source, scenario, eta_at, progress, updated_at}`。最新預測超過 5 分鐘、`prediction_enabled` 關閉或示範紀錄時 `source = 'baseline'`、`eta_at` = 起始估計（未指定衣物時是 `null`）。網站**不能依賴**預測服務。predictor 不預測、不拿來訓練未指定衣物的晾衣。
  - `GET /sessions/:id/prediction`（預測歷史與 EKF 曲線）、`GET /prediction/status`、`POST /prediction/retrain`（排手動重新訓練，等待中的沿用）、`POST/DELETE /garments/:id/dry-weight`（`source: clip` 讀衣夾目前重量，或 `manual` 克數 + `clip_weight_g`）。衣物列表多 `dry_weight_g`、`dry_weight_source`、`dry_weight_at`、`valid_records`。
  - 改紀錄時間會刪掉它的 `session_labels`，讓 predictor 重標。
  - 方法在 `predictor/predictor.yaml` 的 `chain`（依序嘗試）與 `shadow`（只存不顯示）切換；新增方法在 `predictor/src/predictor/methods/` 實作並註冊，網站不用改。
- **示範資料**：和真資料存在同一組表（`clips`、`garments`、`drying_sessions`），以 `is_demo = true` 標記。
  - 列表 API 預設**不回傳**示範資料，要帶 `?demo=include`；每一筆都有 `is_demo`。
  - 複合 FK `(clip_id, is_demo)`、`(garment_id, is_demo)` 保證一筆晾衣和它的衣夾、衣物同為真或同為示範；混用時 API 回 400。
  - 示範資料不會在啟動時寫入，要執行 `make seed`（已經有就略過）；`POST /demo/reset` 只重建示範資料。衣夾-01 不會有示範資料。示範資料（`demo.service.ts`）用名稱互相參照，id 由資料庫產生。
- 韌體更新（`firmware.service.ts`，表 `firmware_images`、`firmware_jobs`、`clip_firmware` 由 `ensureFirmwareSchema()` 建立）：
  - `GET /firmware`（映像檔清單、最近的更新、各衣夾回報的版本）、`POST /firmware`（multipart `file`，只收 ESP32-S3 app image，最大 3 MB）、`POST /firmware/:id/rollout`（`clip_ids`: `"all"` 或 id 陣列，只會排給實體衣夾）、`POST /firmware/jobs/:id/cancel`（只有還在排隊的能取消）。
  - `GET /firmware/:id/image?token=` 是給衣夾下載用的，不需要登入，靠指令裡的 token；`middleware/auth.ts` 的 `apiAuth` 對這個路徑放行。
  - 衣夾用 `http://<MQTT host>:<FIRMWARE_HTTP_PORT>` 下載（預設 `WEB_PORT`，也就是 web 容器的 nginx）。nginx 對上傳路徑放寬到 4 MB。
  - 示範衣夾沒有實體裝置，它們的更新進度由前端模擬（`useFirmware.ts`）。
- 錯誤：呼叫端的錯誤用 `HttpError` 回 400／404／409，資料庫問題回 503。

### 戶外觀測（`/api/v1/weather`、表 `weather_obs`、`weather_stations`）
- **全站一個固定測站**，在網頁上選（`StationDialog.vue`，戶外天氣頁和設定頁），存在 `weather_stations`；`.env` 沒有測站設定。換站 `POST /station` 加一筆（`since` = 現在），不能改過去。舊資料、CSV、圖表用 `stationAt()` 取當時的測站（`rowsOfHistory`／`storedForHistory`）。舊資料庫第一次啟動時用 `weather_obs` 最早那一站補一筆。
- poller（`startWeatherPoller`）每 5 分鐘抓 O-A0001／O-A0003／O-A0002，只存固定測站（雨量用同站號的雨量計）。還沒選測站或沒有 `CWA_API_KEY` 就不寫。`UNIQUE (dataset, station_id, observed_at)`，重複的略過。抓失敗不寫，不能用快取或預設值補。
- **只存晾衣用得到的欄位**：氣溫、濕度、風速、近 1 小時雨量、今日累積雨量、日照（今日累計）、天氣文字，CODiS 另有 `sunshine_1h_h`、`radiation_1h_mj`。風向、氣壓、陣風、紫外線、10 分鐘雨量、原始 JSON 刻意不存，不要加回來。
- `observed_at` 是氣象署的觀測時間（這是例外：衣夾讀值的時間才一律由後端加）。`fetched_at` 是後端抓到的時間。
- **`WeatherElement.Now.Precipitation`（API 的 `rain_mm`、表的 `rain_day_mm`）是本日 0 時至今累積雨量**，不是現在在下雨；現在的雨用 O-A0002 的 `rain_1h_mm`。
- 預報（`services/weather/forecast.client.ts`）：測站所在縣市的 F-D0047 鄉鎮預報（`TOWNSHIP_DATASETS`，2026-11-30 核對過），取行政區那一筆，每 3 小時一段（天氣代碼、3 小時降雨機率、該段開始的溫度）。抓不到回 `forecast_error`，不用縣市預報代替。
- 天氣圖示：7 個 SVG（`web/src/assets/weather/`），`?raw` inline 才能跟主題變色。預報照代碼分類，觀測只有文字（O-A0003 `Weather`）就查 `OBSERVED_TEXT`，查不到用當下預報的代碼（`web/src/utils/weatherIcon.ts`，對照表 `docs/WEATHER-CODES.md`）。
- 欄位路徑有疑問時用 `make weather-check`（可加 `--station`）對照原始欄位。
- 開放資料 API 只給最新一筆；之前的時段用 CODiS 逐時 CSV 匯入（`scripts/import-codis.ts`，`dataset = 'CODiS'`，該小時的量存在 `rain_1h_mm`、`sunshine_1h_h`、`radiation_1h_mj`）。
- CSV 匯出的 8 個 `out_*` 欄位由 `attachOutdoor` 逐欄取最近一筆有值的觀測，10 分鐘資料 20 分鐘內有效、逐時資料 70 分鐘內有效（`OUTDOOR_MAX_AGE_MS`）。改欄位時 `WEATHER_FIELDS`、`OUTDOOR_CSV_COLUMNS`、`ensureWeatherSchema`、migration 012、README 要一起改。
- 天氣圖表 `components/weather/WeatherChart.vue`（戶外天氣頁、單筆晾衣紀錄頁最下面）讀 `/stored`，時間軸和感測曲線共用 `utils/timeAxis.ts`。

### 全站設定（`/api/v1/settings`）
`GET`、`PATCH`。`demo_data`（預設 `true`）、`prediction_enabled`（即時預測，預設 `true`）、`predict_retrain_hour`（0–23/null）、`predict_retrain_delay_min`（0–1440/null；兩者預設 null = 不自動訓練，優先於 `predictor.yaml`），未知 key 回 400。寫 JSONB 時參數要用 `${JSON.stringify(v)}::text::jsonb`：直接 `::jsonb` 的話 Bun 會再編碼一次，存成 JSON 字串。

### 後端分層（`app/src`）
依 Hono 官方「Building a Larger Application」：獨立的 `Hono` 子路由 + 全域 `onError`，不用 ORM、不用 Controller class。
- **routes**：只解析參數、呼叫 service／repository、回傳 JSON。錯誤直接 `throw`：呼叫端的錯用 `HttpError(400|404|409)`，其他（資料庫、MQTT）交給 `onError` 回 503。每條路由前面放 `unavailable('資料庫無法…')` 指定 503 的訊息。路由不要自己 try/catch 假裝成功。
- **services**：商業邏輯、純函式（換算、預測、驗證）與外部整合（MQTT、氣象署）。需要交易時用 repository 的 `withDrying(tx => …)`，把 `tx` 傳給 repository。
- **repositories**：只有 SQL，不碰 `Context` 或 HTTP 狀態碼。用 `requireSql('drying')` 這類寫法取得連線：沒連線或該組表還沒建好會丟 `DbUnavailableError`（→ 503）。UUID 參數寫 `${id}::uuid`，JSONB 寫 `${JSON.stringify(v)}::text::jsonb`。
- **schema**：新表或新欄位加在 `db/schema/*.schema.ts`（`CREATE TABLE IF NOT EXISTS`／`ADD COLUMN IF NOT EXISTS`），需要時放進 `ensureAllSchemas()` 的順序裡，並在 `db/migrations/` 放一份 SQL。
- **測試**：`tests/helpers.ts` 的 `mount(prefix, route)` 會套上全域錯誤處理；`/clothes` 底下全部用 `routes/index.ts` 的 `clothesApi`。
- 空氣盒子（MAPS）的 `devices.repo.ts`／`sensors.repo.ts` 沿用 MAPS-server 的記憶體替身（`repositories/memory.ts`，只為了讓舊的 MAPS 測試不用資料庫）；衣夾、晾衣、韌體、天氣、設定一律沒有替身，沒資料庫就 503。
- `GET /api/v1/devices` 每台盒子多帶 `latest`（和 `/devices/:id/sensor/latest` 的 `data` 一樣的一筆）與 `last_reading`，列表頁不用再逐台查詢。

## 指令

用 `Makefile`（`make help` 列出全部）。Windows 沒有 make，對應的 docker compose 指令在 README 的「Makefile 指令一覽」。

```bash
make setup       # 第一次：建立 .env、產生 MQTT 密碼，印出 ESP32 與 MAPS 盒子要填的設定
make up          # 正式模式，全部在 Docker：http://localhost:8088（會 --build）
make dev         # 開發模式：後端在 Docker 熱重載 + 本機 Vite：http://localhost:5173
make down        # 停止容器（只停不刪）
make logs        # 追蹤 app 日誌；make logs s=postgres
make test        # 後端 bun test + 前端 build
make typecheck   # 前端型別檢查（vue-tsc 2.2 + TypeScript 5.8）
make sim         # 沒板子時送模擬衣夾資料（SIM_COUNT=10 可改筆數）
make seed        # 寫入示範資料（衣夾-02～06、衣物、晾衣紀錄）；已經有就略過
make check       # MQTT 帳密是否正確、哪些裝置被拒絕
make weather-check   # 用 CWA_API_KEY 抓一次，印出固定測站的解析結果與鄉鎮預報（不寫資料庫）
make weather-import f=檔案.csv station=466920 name=臺北   # 匯入 CODiS 逐時 CSV
make up-predict  # 啟動選用的預測服務（停用：docker compose stop predictor）；make predict-once / predict-train
make test-predict   # 預測服務 pytest（本機需要 uv）
make smoke       # 整合測試，需要 tools/config.json，會寫入測試資料
```

改完前端要看正式模式的畫面，記得 `make up`（或 `docker compose up -d --build web`）；只 `docker compose up -d` 會沿用舊 image。

## 規則

- **Git 分支與 PR 規範**：統一從最新的 `main` 切出功能／修復分支，完成後開 PR 合併回 `main`（不再使用 `dev` 分支，不要直接 push `main`）。
- **不得用假資料冒充真資料**。資料庫讀不到就回 503，不能改用記憶體資料或預設值假裝成功。示範資料一律以 `is_demo` 標記、API 預設排除，畫面上要加「示範」標籤（`components/clothes/DemoTag.vue`），統計只算真資料；用到示範資料的頁面，底部一定要註明。
- **時間一律由後端加**，顯示時用台北時間。
- 資料表用 `CREATE TABLE IF NOT EXISTS` 寫在啟動時會跑的 `ensure*Schema()` 裡，新舊資料庫都能用；同時在 `db/migrations/` 放一份 SQL。
- **不要執行 `docker compose down -v`**，會刪掉資料庫 volume。
- `.env` 不進 git。**`MQTT_USERNAME`／`MQTT_PASSWORD` 一定要在 `.env` 設定**（範本帳號 `clothes`），程式裡沒有預設帳密，少了 compose 和 app 都會拒絕啟動。broker 只有這一組帳號，ESP32 和 MAPS 盒子要用同一組；帳密、topic、TLS 見 `docs/MQTT.md`。`CLOTHES_AIRBOX_ID` 可指定衣夾預設配對的空氣盒子，`CLOTHES_MQTT_TOPIC` 可改衣夾 topic（預設 `clothes/raw`）。

## 前端架構（`web/src`）

- **主題**：`styles/main.css` 定義深色（預設）和亮色兩組 token（`--bg --sf --tx --ac --wa …`），舊的 `--color-*` 也對應到同一組 token，所以空氣盒子頁面也會跟著換色。SVG 和 Chart.js 需要實際色碼時用 `composables/useTheme.ts` 的 `palette`；兩邊的色碼要保持一致。
- **API 層**：所有 REST 呼叫都走 `web/src/api/`（`client.ts` 的 `apiRequest()`：預設 10 秒逾時、`AbortSignal` 取消、伺服器的錯誤訊息變成 `ApiError`；按領域分 `clothes`、`drying`、`devices`、`firmware`、`weather`、`settings`、`prediction`）。composable 和頁面不要再自己寫 `fetch`／`request()`。
- **即時更新**：全站只有一條 `/ws`（`realtime/wsClient.ts`：`subscribe(type, handler)`、`onReconnect(handler)`，斷線 1 s → 30 s 退避重連）。不要再開新的 WebSocket，也不要加輪詢；格式和規則見 `docs/REALTIME.md`。
- **真實資料**：`composables/useClothesData.ts`。module 層級的共用狀態，`useClothesLive()`／`useClothesHistory()` 有頁面使用時，先用 REST 載入一次 `/latest`、`/history`、`/airboxes`，之後只靠 `/ws` 的 `clothes_raw`（目前跟著的衣夾）和 `sensor`（配對的空氣盒子）更新：**沒有新讀值時數值和時間軸都不動**，有新讀值時把點接上去、時間窗往後移並裁掉超出起點的點。「資料中斷」是每 5 秒的本地計時器（`stale_after_ms`，不發請求）。`/ws` 重新連上時重新載入 latest 與目前的歷史範圍。衣夾-01 配對的空氣盒子從 `/clips` 讀，改的時候 `PATCH /clips/c1`，伺服器存好才更新畫面（`setClipAirbox`）。示範衣夾的預測方式走 `useClothesMock` 的 `setMethod`；實體衣夾的預測只用重量，衣夾詳細頁顯示預測服務狀態（`components/clothes/PredictorPanel.vue`）。
- **即時預測**：`composables/usePrediction.ts`（來源標籤、`liveView` 算剩餘水分／已乾／收集資料中、衣物的預測模式、預測 API 走 `api/prediction.api.ts`）。預測服務狀態是共用的 `usePredictorStatus()`（衣夾詳細頁、設定頁），晾衣中的 `live` 在 `useDrying.ts`，兩者都跟著 `/ws` 的 `prediction_changed` 重新載入，不輪詢；單筆紀錄頁跟著 `clothes_raw`／`prediction_changed`／`drying_changed` 更新。乾重在衣物詳細頁（`DryWeightPanel.vue`），紀錄頁的預測圖在 `PredictionCharts.vue`。隨機森林的進度是時間比例，畫面標「估計」，不據此說已乾。
- **全站設定**：`composables/useSettings.ts`。localStorage `clothes-settings-cache` 只用來讓第一次畫面一致，伺服器回應後以伺服器為準。
- **衣夾 id**：實際衣夾的 UUID 從 `/clips` 取得（`!is_demo` 而且有 `topic`），不要寫死。示範衣夾的外觀（`DEMO_LOOK`）用名稱對應。新增、編輯衣物時，同類已有同名會先在表單提示（`garmentNameTaken`）。
- **衣夾、衣物、晾衣、紀錄**：`composables/useDrying.ts` 從 API 載入（示範開啟時帶 `?demo=include`），每一筆都有 `demo`。**不輪詢**：第一個頁面打開時載入一次；寫入成功後只重新載入那個寫入會影響的部分（例如改衣物只重載衣物）；其他分頁的寫入靠 `/ws` 的 `drying_changed` 同步；各衣夾的最新讀值和在線狀態跟著 `clothes_raw`；重新連上 `/ws` 時全部重載。紀錄預設只載最近 100 筆（總覽、示範曲線夠用），需要完整歷史的頁面（全部紀錄、衣物詳細、開始晾衣的預測）用 `useClothesMock({ fullHistory: true })` 才載到 1000 筆。寫入失敗時畫面不變並顯示錯誤（`actionError`）。localStorage 的 `clothes-demo-v1`、`clothes-local-v1` 已不再使用。
- **空氣盒子詳細與歷史頁**：`views/DeviceDetailView.vue`、`views/HistoryView.vue` 只負責載入資料與組合元件，畫面在 `components/airbox/`：`SensorMetricsGrid`（23 項指標卡片依 `constants/metrics.ts` 的 `METRIC_GROUPS`／`METRIC_DEFINITIONS.card` 產生，CO2 超出 0–10000 顯示「暖機中」）、`DeviceHeaderCard`（改名、版本、IP、模組）、`DeviceConfigPanel`（回報頻率、上傳開關、硬體維護指令）、`HistoryFilterBar`、`MetricSelectorPanel`、`HistoryStats`。詳細頁不輪詢，訂閱 `/ws` 的 `sensor`／`status`／`online`／`command_ack`；歷史頁換盒子或日期時用 `AbortController` 取消上一個查詢。新增指標或改卡片文字改 `constants/metrics.ts`，不要在頁面手寫。
- **空氣盒子清單**：`composables/useDevices.ts`，`GET /devices` 一次拿到每台盒子和它的最新一筆（不再逐台查 `/sensor/latest`），之後跟著 `/ws` 的 `sensor`／`status`／`online` 更新。
- **韌體更新狀態**：`useFirmware.ts` 打開設備頁時讀一次 `/clothes/firmware`，之後收到 `firmware_update` 或重新連線才重讀。
- **打包**：`router/index.ts` 每個頁面都是 `() => import(...)` 懶載入；Chart.js 的主題預設值在 `utils/chartTheme.ts`，只有畫圖的元件 import 它，所以首頁不會載入 Chart.js。新增用 Chart.js 的元件記得 `import '../utils/chartTheme'`。
- **示範感測資料**（`utils/demoSensor.ts`，範本在 `constants/dryingRuns.ts`）：示範衣夾的重量、電阻、電容讀值，和總覽的示範剩餘水分，都由同一個產生器算出。範本來自 11/14～11/20 五次真實晾衣（100 kΩ 分壓，電阻先換成歐姆再用 1 MΩ 公式換回讀值；約 3 MΩ 以上是依趨勢延伸）。每筆示範晾衣有 `drying_sessions.demo_seed`，同一個種子永遠畫出同一條曲線，新的晾衣用新的種子。開始晾衣選示範衣夾時可以設定「現在乾到幾 %」，前端用種子算出要往前推多久，送 `POST /sessions` 的 `demo: { seed, elapsed_min }`（只限示範衣夾）。示範資料不寫進 `clothes_raw`，也不提供匯出。
- **`composables/useClothesMock.ts`**：頁面讀資料的入口（`state.garments/sessions/records` 等），底下是 `useDrying.ts`。只有「不是紀錄」的示範內容留在前端：示範衣夾的外觀（晶片、IP、訊號、故障）、示範天氣、示範剩餘水分曲線、各感測法的示範誤差。
- **真假依衣夾分**：衣夾-01 只能晾真的衣物，示範衣夾只能晾示範衣物（開始晾衣、更換衣物都照這個過濾）。實體衣夾的預計乾燥時間和剩餘水分用 `live`（沒有即時預測時是起始估計、剩餘水分 `NONE`，剛開始顯示「收集資料中」）；示範天氣的下雨提醒只套用在示範的晾衣。
- **示範資料開關**：設定頁的「示範資料」（存在伺服器的 `demo_data`，所有瀏覽器一樣；伺服器存好才切換，失敗會顯示錯誤）。開啟時真的和示範的混在一起顯示並加標籤；關閉時只有真的。
- **首頁與開發者模式**：`/` 是總覽 `views/OverviewView.vue`，所有人看到的唯一首頁（2026-12 起，原本開發者模式才有的簡易首頁 `/simple` 併進總覽，`/simple` 轉址到 `/`）。總覽有自動晾衣：掛上濕衣服後的前 40 分鐘（`clips.pending_hang_at`）顯示「偵測到掛上衣服，確認中」（晾衣中時改成一則提醒），確認後自動開始的晾衣是「未指定衣物」，在「更多 → 選擇衣物」選是哪件（可以不選）。
  - **天空背景**：`components/home/HomeSky.vue`（`backdrop`：只畫天空、太陽／月亮、雲、雨）只當衣服那一塊（`.carousel`，圓角卡片，`isolation: isolate`、天空 `z-index: -1`）的背景，照時段（`dayPart`）與天氣（`useWeatherNow`、`observedCategory`）變化；標題和右欄資訊直接放在頁面底色上，沒有玻璃面板，導覽列也是一般實色（之前試過天空鋪滿整個上半部加半透明面板、透明導覽列，調不好，已放棄）。輪播點在卡片外面（下方），衣服在卡片裡盡量放大、可以跨到地面上：桌機衣服維持原本大小（最高 600px，置中在卡片裡）；手機、平板的卡片用 `contain: size` 只拿第一屏剩下的高度（grid 那一列是 `1fr`），衣服再填滿卡片，所以不用再手調衣服寬度。卡片下緣有一塊綠色草地（`.ground`，顏色依時段，和 `HomeSky` 共用 `components/home/sky.ts` 的 `SKY`）。曬衣繩一律白色、下面墊一條半透明深色的底線，衣架和衣服輪廓全站一律近黑色（`GarmentFigure` 的 `LINE`，衣物管理、開始晾衣也一樣；空衣架的虛線用淡色 `palette.mu`）、底下墊一條較粗的淡白線（`CASE`，清楚的白邊，不用模糊光暈）——插圖常用的雙層外框（halo／casing），在亮的白天、暗的晚上都看得清楚；曬衣繩畫在衣服後面，`GarmentFigure` 的 `rope` 在掛鉤裡補畫一小段繩子（`ROPE_Y` = 27，穿過掛鉤上半圈、會跟兩側交錯；外面的繩子 `.line` 往下移到同一高度），夾在掛鉤後半（`HOOK_BACK`）和前半（`HOOK_FRONT`）之間：一邊繩子在上、一邊掛鉤在上，看起來是掛著（總覽與開始晾衣都用）；卡片上的左右箭頭、輪播點跟著天空時段變色（`sky`）。標題旁的「＋ 新增」是新增晾衣事件，跟「查看紀錄」同一種小外框按鈕（`head-btn`），開發者模式的預覽選單也用同樣的高度和外框；開發者模式時標題列多「天氣」「時段」兩個下拉選單預覽天空（只影響畫面，重新整理就回到自動）。背景的雨一滴約 2.2–3.1 秒落下。全站只有一個藍色主色 `--ac`（深色 `#4AA6D4`、亮色 `#2A8FBE`，原本的青色已換掉；`--water` 就是 `var(--ac)`，SVG 用 `palette.ac`／`palette.water`），進度格、進度條、衣服裡的水、設備在線、連結都用它，不要再各寫色碼。查看紀錄、⋯ 的 hover 底色放在 `::before` 只淡入淡出 opacity（不重畫按鈕）：重畫型的 background-color 過渡在 Brave 會偶爾閃一格舊顏色（從螢幕錄影逐格確認）。
  - **右欄內容**：重點只有三樣——預計乾燥時間（大字）與它下面的十格進度（`components/home/DryBlocks.vue`，就是 100 − 剩餘水分，所以沒有另外的剩餘水分格子）放在同一張卡片，下面是室內溫濕度的雙欄小卡片，接著是注意事項（提醒列）和天氣卡。提醒列只在有提醒時出現，沒事時不放「目前沒有需要注意的狀況」這種佔位行。下雨警告的天氣卡（`WeatherCard.vue` 的 `warn`）沿用一般卡片底色，只用偏灰的暖色細框和收斂過的暖色標題標示，不用整塊土黃底，也不用亮黃框。右欄的小卡片（預計乾燥時間、室內溫濕度、天氣卡）都是不透明的 `--sf2` 加同一條 1px 內框（`--card-line`，就是 `--bd2`），不要各用不同的透明度。按鈕、選單項目的 hover 變色都有 0.2 秒過渡（起點用 `--sf2-clear`／`--bg-clear` 這種「同色全透明」，不要用 `transparent`：它是透明的黑色，Safari 會先淡成灰再消失，看起來像閃一下），「⋯」選單淡入滑出，不要直接切換。動作放在名稱右邊：小的「查看紀錄」和「⋯」選單（更換衣物、衣物資訊、衣夾狀況、更換空氣盒子、結束晾衣），選單靠右往下展開。進度沒有預測時依已晾時間 ÷ 預計時間（標「估計」）。進度格不做上浮動畫，只有下一格慢慢變色。未指定衣物沒有自己的起始估計，用過去真實 `dry` 紀錄的 20／50／80 百分位（`utils/dryingDay.ts` 的 `roughMinutes`，要 3 筆以上）當預計時間，標「通用估計」；有預計時間時對話框多一行「最早／最晚」（`errorRatios`／`etaRange`）。總覽不再畫乾燥曲線；曲線在單筆紀錄頁（「查看紀錄」按鈕直接連到這次晾衣的 `/sessions/:id`）。
  - 天氣用 `composables/useWeatherNow.ts`、`components/home/WeatherNow.vue`：沒晾衣服時是天氣卡（今天幾點可能下雨，或現在的天氣）加接下來 5 段預報；晾衣中只放天氣卡，雨會在預計乾燥時間（或最晚時間）前來就變黃色「幾點前記得收進來」。天氣卡不附戶外溫濕度：總覽的格子已經有空氣盒子的室內溫濕度（衣服旁邊的環境），兩組放一起容易搞混；戶外溫濕度在 `/weather`（降雨機率 ≥ 50% 算可能下雨）。
  - **開發者模式**（設定頁，`composables/useDevMode.ts`，存在 localStorage `clothes_dev_mode`）：沒開時導覽列是「總覽、衣物管理、戶外天氣」，開了再多「設備狀況、空氣歷史」，示範資料也才顯示。沒開時 `router` 只開放 `OPEN_ROUTES`：首頁、設定、登入、衣物管理（`/garments`）、`/garments/:id`、`/sessions`、`/sessions/:id`、`/weather`，以及總覽會連到的 `/start`、`/clips/:id`、`/devices`；其他導回首頁。
- **總覽版面規則**（`views/OverviewView.vue`）：
  - 桌機（寬 ≥ 901px、高 ≥ 600px）「往下查看更多」以上固定在一個畫面內；字級、間距用 `clamp(rem, vh, rem)` 隨高度縮放，太高的面板在右欄內捲動。
  - **切換衣物時版面不能跳**：每一格固定單行、固定行高；沒資料時用同樣大小顯示 `NONE`／`無數據`，不要換成不同字級的說明文字（提醒列例外：沒有提醒就不顯示）。新增欄位時照這個做。
  - 平板與手機（寬 ≤ 900px）：上半部至少滿一個螢幕高（`min-height: calc(100dvh - 64px)`），「晾衣中」等區塊不會擠進第一屏；衣服卡片只拿剩下的高度、衣服填滿卡片；矮手機（高 ≤ 720px）再用一組更緊的間距。往下捲才是其他區塊。上面是天空圖（曬衣繩、衣服、輪播點在上面），天空淡出到頁面底色後，資訊直接接在下面，不另外包一塊面板（沒有圓角或邊界）；按鈕都在名稱旁，手機不用往下捲就看得到。預計乾燥時間旁的來源標籤放不下時（`@container`）整個隱藏，不要被切一半。
  - 衣物名稱等長文字用 `…` 截斷（`title` 顯示全名），不要讓按鈕被擠到下一排。
  - 空氣盒子超過 1 小時沒更新顯示「無數據」；衣服輪播到頭就停，不會繞回另一邊。
- **衣物管理**：導覽列「衣物管理」包含 `/garments*` 和 `/sessions*`。衣物的名稱、樣式、顏色、材質只在衣物詳細頁編輯（總覽的「編輯衣物」會跳過去）；晾衣中的衣物改了樣式或材質，存好後用 `swapGarment` 重算這次的預測。紀錄頁的曲線用 `components/clothes/RawCharts.vue`、拖曳選取用 `composables/useRangeSelect.ts`（衣夾詳細頁也用同一份），資料用 `useClothesData.ts` 的 `fetchRawHistory`／`downloadRawCsv`，不碰衣夾詳細頁共用的範圍。原始資料只來自實際衣夾，示範紀錄沒有曲線，顯示說明。
- **字級一律用 rem**，不要寫死 px（Chart.js 的 canvas 字和 SVG 的 `font-size` 屬性例外）。
- 頁面：`/` 首頁＝總覽（所有人，含手動開始晾衣的入口）；導覽列給所有人的有 `/garments` 衣物管理（新增、刪除）、`/weather` 戶外天氣；總覽連到的 `/start` 開始晾衣、`/garments/:id` 衣物詳細（樣式設定、這件的紀錄）、`/sessions` 全部晾衣紀錄、`/sessions/:id` 單筆紀錄（感測曲線、CSV、改衣物、刪除）、`/clips/:id` 衣夾詳細、`/devices` 設備狀況（含空氣盒子清單）也開放；以下要開發者模式：`/sessions/:id/time` 修改紀錄時間（在曲線上拖曳，圖表最長 2 天）、`/devices/:id` 空氣盒子詳細、`/history` 空氣歷史。`/settings` 都能開。`/overview`、`/simple` 轉址到 `/`，`/air` 轉址到 `/devices`，`/login` 是登入頁。
- **登入**：除了 `/login` 以外的頁面都要登入。`router/index.ts` 的 `beforeEach` 先用 `composables/useAuth.ts` 的 `checkSession()`（`GET /api/v1/auth/me`）確認，沒登入就導到 `/login?redirect=…`（`views/LoginView.vue`，登入後回到原本的頁面）；導覽列有登出。帳號密碼用 `scripts/setup.sh admin` 設定，後端在 `routes/auth.route.ts`、`middleware/auth.ts`。

## 容易踩的坑

- `web/package.json` 鎖的 `vue-tsc` 1.8 跟現在的 TypeScript 不相容，跑了會直接報錯；`bun run build` 沒用到它。型別檢查用 `make typecheck`（另外裝 `vue-tsc@2.2` + `typescript@5.8`）。
- 本機 5432 可能被其他專案佔用，可以臨時改 port：`POSTGRES_PORT=5433 docker compose up -d`（不用改 `.env`）。
- `tools/*.py` 會產生 `tools/__pycache__/`（已在 `.gitignore`），不要 commit。
- `smoke_*.py` 會寫入測試資料而且不會刪除；`smoke_maps.py` 建立的 `SMOKE-TEST-01` 會出現在空氣盒子選單裡。只在測試用的資料庫跑。
- `tools/smoke_clothes.py` 還沒跟上兩個改動：資料中斷門檻已改成 3 分鐘（腳本還等 15 秒），`history?limit=` 改成時間分段平均（腳本還檢查 `truncated`）。要用之前先改這兩項。
- 衣夾-01 沒在送資料時顯示離線，「開始晾衣」不能選它。沒有板子時先 `make sim`。
- 舊資料庫的衣夾、衣物、晾衣如果還是文字 id（`c1`、`g_xxx`），app 啟動時會自動轉成 UUID（`convertTextIds()`，只跑一次，關聯和衣夾-01 的設定都保留）。
- Bun SQL 傳字串參數給 uuid 欄位時，查詢裡要寫 `${id}::uuid`。
- `devices.network`／`devices.modules` 以前用 `::jsonb` 寫入，被存成 JSON 字串；已改成 `::text::jsonb`，啟動時（`clothes.schema.ts`，migration 015）會把舊的字串轉回物件。前端讀這兩欄用 `utils/airbox.ts` 的 `jsonField()`。
- 示範開關開著卻沒有任何示範資料：還沒執行過 `make seed`（或到全部晾衣紀錄頁按「建立示範資料」）。
