# 2026 NTNU IoT：智慧衣夾

以 [soraimahiro/MAPS-server](https://github.com/soraimahiro/MAPS-server) 為基礎，加入智慧衣夾的原始資料收集、晾衣紀錄與戶外氣象顯示，原本的 MAPS 空氣盒子功能也保留在同一個系統裡。

資料流程為 **ESP32 → MQTT → server 加收到時間 → PostgreSQL → 網頁數值與曲線**，並提供自動晾衣紀錄、乾燥預測與衣物照片辨識。
帳號與 Session 由 DB 管理；照片只有明確同意後才進入受保護的訓練候選庫，沒有自動重訓或發布。

Android 安裝版與建置／簽署說明見 [docs/ANDROID.md](docs/ANDROID.md)。Web 與 App 登入後都預設顯示完整功能；使用同一套 REST 與 WebSocket，不另開原生資料通道。

## 目錄

- [需要的軟體](#需要的軟體)
- [快速開始](#快速開始)
- [開發模式（即時更新）](#開發模式即時更新)
- [Makefile 指令一覽](#makefile-指令一覽)
- [測試](#測試)
- [ESP32 與 MQTT](#esp32-與-mqtt)
- [網頁、API 與資料庫](#網頁api-與資料庫)
- [專案結構](#專案結構)

## 需要的軟體

| 軟體 | 用途 |
| --- | --- |
| Docker Desktop（Linux containers） | 跑 mosquitto、PostgreSQL、後端、正式版前端 |
| [Bun](https://bun.sh) | 開發模式的前端（Vite）、`make test` 的前端 build |
| make | macOS / Linux 內建。Windows 沒有 make，改用下表的 docker compose 指令 |
| Python 3.8 以上 | 只有 smoke 整合測試需要，不用另外裝套件 |

## 快速開始

**升級前先備份 DB。** 舊環境變數／htpasswd 登入需先建立 DB 管理員；已使用 DB 帳號的環境不必重新 bootstrap。管理員復原會停用其他管理員並撤銷所有 Session，詳見 [帳號與 Session 遷移](docs/DATABASE-AUTH.md)。

在 repository 根目錄執行：

```bash
make setup   # 第一次：建立 .env、產生 MQTT 密碼，並印出 ESP32 與 MAPS 盒子要填的設定
./scripts/setup.sh admin --http   # 首次建立 DB 管理員（會確認並問密碼兩次）；HTTPS 不加 --http
make up      # 啟動全部服務（正式模式）
make check   # 確認 MQTT 帳密正確、列出被拒絕的裝置
```

Windows（PowerShell；啟動前先依 [帳號設定](docs/DATABASE-AUTH.md) 建立 DB 管理員，也可用 Git Bash 執行上述 admin 指令）：

```powershell
.\scripts\setup.ps1
docker compose up -d --build
.\scripts\setup.ps1 check
```

照片功能與使用限制：[衣物辨識](docs/GARMENT-RECOGNITION.md)、[候選照片／同意與撤回](docs/TRAINING-CANDIDATES.md)。

啟動後：

- 智慧衣夾：http://localhost:8088
- 原有空氣盒子：http://localhost:8088/air
- MQTT：這台電腦的區域網路 IP，預設 port 1883

### 加入一支衣夾

伺服器這邊不用做任何設定。衣夾（韌體 0.5.0 以上）只要知道 Wi-Fi 和 MQTT 主機：

1. 衣夾開機後按住 BOOT 鍵 3 秒，手機連上 `Clothes-Setup-xxxx` 熱點，打開 `192.168.4.1`。
2. 填 Wi-Fi，以及 `make setup` 印出的 MQTT 主機、port、帳號、密碼，按測試並儲存。
3. 衣夾送出第一筆資料後，網頁的「設備狀況」就會自動多一支衣夾，名稱可以再改。

每支衣夾用自己晶片的編號當 id，topic 是 `clothes/<id>/raw`，不用設定。

`.env` 不會上傳 GitHub。MQTT 帳號、密碼都必須在 `.env` 設定（範本帳號為 `clothes`），沒設定時服務不會啟動。**ESP32 與 MAPS 盒子都必須使用同一組帳密**，否則 broker 會拒絕連線。忘記要填什麼時，執行 `make show` 再印一次。

停止服務用 `make down`（只停容器，資料保留）。**不要執行 `docker compose down -v`**，那會刪除資料庫 volume。

## 開發模式（即時更新）

正式模式的前端是 build 好的靜態檔，由 nginx 提供；後端程式也是 build 進 image。改程式後要重新 build 才看得到。開發時改用：

```bash
make dev     # 網址 http://localhost:5173
```

`make dev` 會做這些事：

1. 停掉正式版的 `web` 容器（如果有在跑）。
2. 用 `docker-compose.yml` 疊加 [docker-compose.dev.yml](docker-compose.dev.yml) 啟動 mosquitto、PostgreSQL、app：
   - app 掛載 `app/src`、`app/scripts`、`app/tests`，並以 `bun --watch` 執行，**改後端檔案會自動重啟**。
   - 不啟動 nginx 的 `web` 容器。
3. 在本機跑 Vite（`web/`），**改前端檔案畫面會即時更新**。`/api`、`/ws` 由 Vite 轉到 `localhost:3000` 的 app。

注意：

- Ctrl-C 只會停掉 Vite，後端仍在 Docker 跑，要停請用 `make down`。
- 只想開後端、自己另外開前端時，用 `make dev-backend`，再到 `web/` 執行 `bun run dev`。
- 改了 `app/package.json` 的依賴時，`make dev` 每次都會重新 build image，會自動裝好。
- 5173 被佔用時，Vite 會自動改用下一個 port，以終端機印出的網址為準。
- 開發模式和正式模式共用同一個資料庫 volume，切換不會遺失資料。要回到正式模式，執行 `make up`。

Windows：

```powershell
docker compose stop web
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
cd web; bun install; bun run dev
```

## Makefile 指令一覽

執行 `make` 不加參數會列出所有指令。Windows 請直接執行右欄的指令。

| 指令 | 用途 | 對應指令（Windows） |
| --- | --- | --- |
| `make setup` | 第一次使用：建立 `.env`、產生 MQTT 密碼 | `.\scripts\setup.ps1` |
| `make show` | 印出 ESP32 與 MAPS 盒子要填的 MQTT 設定 | `.\scripts\setup.ps1 show` |
| `make check` | 確認 MQTT 帳密正確、列出被拒絕的裝置 | `.\scripts\setup.ps1 check` |
| `make up` | 正式模式：全部在 Docker，http://localhost:8088 | `docker compose up -d --build` |
| `make dev` | 開發模式：後端熱重載 + 本機 Vite，http://localhost:5173 | 見[開發模式](#開發模式即時更新) |
| `make dev-backend` | 只啟動開發模式的後端，不跑 Vite | `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build` |
| `make down` | 停止所有容器（只停不刪，資料保留） | `docker compose --profile predict stop` |
| `make up-predict` | 啟動選用的乾燥預測服務（見[乾燥預測](#乾燥預測)） | `docker compose --profile predict up -d --build predictor` |
| `make predict-once` | 預測服務只跑一輪並印出結果 | `docker compose --profile predict run --rm predictor python -m predictor once` |
| `make predict-train` | 立刻重新訓練隨機森林 | `docker compose --profile predict run --rm predictor python -m predictor train` |
| `make restart` | 重啟 app | `docker compose restart app` |
| `make ps` | 容器狀態 | `docker compose ps` |
| `make logs` | 追蹤 app 日誌；`make logs s=postgres` 可換服務 | `docker compose logs -f app` |
| `make test` | 後端測試 + 前端 build | 下面兩列 |
| `make test-app` | 後端單元測試（不需要先啟動服務） | `docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps -T app bun test` |
| `make test-web` | 確認前端能 build | `cd web; bun install; bun run build` |
| `make typecheck` | 前端型別檢查（vue-tsc 2.2 + TypeScript 5.8） | — |
| `make test-predict` | 預測服務測試（本機需要 [uv](https://docs.astral.sh/uv/)） | `cd predictor; uv run pytest -q` |
| `make sim` | 送 60 筆模擬衣夾資料；`make sim SIM_COUNT=10` 可改筆數 | `docker compose exec -T -e SIM_COUNT=60 app bun scripts/publish-clothes.ts` |
| `make seed` | 寫入示範資料（衣夾-02～06、衣物、晾衣紀錄）；已經寫過就略過 | `docker compose exec -T app bun scripts/seed-demo.ts` |
| `make weather-check` | 用 `CWA_API_KEY` 抓一次氣象署，印出固定測站的解析結果、原始欄位與鄉鎮預報（不寫資料庫） | `docker compose exec -T app bun scripts/check-weather.ts` |
| `make weather-import f=檔案.csv station=466920 name=臺北` | 匯入 CODiS 逐時 CSV 到 `weather_obs`（單日檔加 `date=2026-11-14`） | `Get-Content 檔案.csv \| docker compose exec -T app bun scripts/import-codis.ts --station 466920 --name 臺北` |
| `make smoke` | 整合測試 MQTT → DB → API | `python tools/smoke_clothes.py`、`python tools/smoke_maps.py` |

`make typecheck` 第一次執行時會把工具裝到 `~/.cache/iot-server-typecheck`。不用 `web/package.json` 裡的 vue-tsc 1.8，因為它和現在的 TypeScript 不相容。

## 測試

### 單元測試

```bash
make test        # 後端 bun test + 前端 build
make typecheck   # 前端型別檢查
```

後端測試不需要資料庫，也不需要先啟動服務。

### 沒有板子時送模擬資料

以下會寫入**模擬資料**，只在展示用資料庫執行；開始正式實驗前停止模擬器並使用獨立資料庫。

```bash
make sim   # 需先 make up 或 make dev
```

發送 60 筆後自動結束，首頁應出現三條曲線。這不是硬體實測。

### 示範資料（衣夾-02～06、衣物、晾衣紀錄）

```bash
make seed  # 需先 make up 或 make dev；已經寫過就略過
```

示範資料和真資料存在同一組資料表，以 `is_demo = true` 標記：API 預設不回傳，設定頁開啟「示範資料」後才會一起顯示，並加上「示範」標籤。衣夾-01 是實際的衣夾，不會有示範資料。要重來請到晾衣紀錄頁按「重設示範資料」，只會重建示範資料，真資料不受影響。

### 整合測試（smoke test）

```bash
cp tools/config.example.json tools/config.json   # 第一次：填入網址與帳密（不會讀 .env）
make smoke                                        # 需先啟動服務
```

smoke 測試會寫入測試讀值，驗證 MQTT、DB、API；clothes 測試另外會重啟本專案 app，檢查重啟後資料仍保存，以及斷線提示。請在沒有真實裝置發送的展示環境執行，測試資料會保留。詳見 [tools/README.md](tools/README.md)。

## ESP32 與 MQTT

### ESP32 設定

程式位於 [firmware/esp32-s3](firmware/esp32-s3)，使用 **ESP-IDF 6.1**，不是 Arduino sketch。完整接線、編譯與燒錄步驟見[韌體操作說明](firmware/esp32-s3/README.md)。

- 首次燒錄後可用手機熱點配網；Wi-Fi 與 MQTT 設定會保存到板子的 NVS，斷電仍保留。
- 也可將 `main/app_config.example.h` 複製成 `main/app_config.h` 填入初始設定；已保存的 NVS 設定優先，`app_config.h` 已加入 gitignore。
- 換展示場地：開機後長按 ESP32 GPIO0 約 3 秒，手機連上設定熱點、開啟 `192.168.4.1` 即可換 Wi-Fi 與 MQTT，不需重新燒錄。
- 使用本機 broker 時，電腦與 ESP32 需能互通，防火牆需允許 TCP 1883；ESP32 的 broker 不能填 localhost。

### MQTT 約定（衣夾）

Topic：`clothes/<id>/raw`，`<id>` 是衣夾自己的編號（ESP32 的 MAC，例如 `FC012CD245E0`），不用設定；伺服器收到新編號的第一筆資料就會自動多一支衣夾。約每分鐘一筆（有人碰衣夾時每 10 秒），QoS 1、retain=false，斷線不補傳歷史資料。每筆的 hx711_raw 是 10 次讀值的中位數。

```json
{"hx711_raw":86042,"ads1115_raw":7799,"touch_raw":31875}
```

| 欄位 | 內容 |
| --- | --- |
| hx711_raw | HX711 原始有號計數，不是 g |
| ads1115_raw | ADS1115 A0 原始有號 ADC 計數，不是 V 或 Ω |
| touch_raw | ESP32-S3 GPIO10 touch 原始計數，不是 pF |

- 讀取失敗的欄位傳 `null`，不能以 0 假裝讀取成功。
- ESP32 不傳時間，server 在收到訊息時加上 UTC timestamp。
- 只接受這三個欄位、合法整數範圍或 null。
- 這版針對一個夾子，請勿讓多個真實裝置或模擬器同時發佈到同一個 topic。

帳密流程、所有 topic（含 MAPS 空氣盒子）見 [docs/MQTT.md](docs/MQTT.md)。

### TLS 與外網連線

這版沿用上游展示用認證機制，適合受信任的本機展示網路。若需要讓外網裝置透過 port forwarding 連線，可以啟用 8883 TLS（見 [docs/MQTT.md](docs/MQTT.md#6-tls-與-port-forwarding8883)）。

- ESP32 只能驗證公開 CA（例如 Let's Encrypt）簽發的網域憑證；用自簽憑證時，ESP32 只能留在區網連 1883。
- 遠端 broker 可在韌體啟用 `APP_MQTT_TLS 1`、設定 port 8883，韌體會校時並驗證伺服器憑證。設定方式見韌體操作說明的「遠端 MQTT TLS」。
- 改送遠端後，請使用對應的遠端網站觀察資料；本機儀表板不會自動同步遠端資料。

## 網頁、API 與資料庫

### 網頁

首頁顯示三個原始值、server 收到時間與歷史曲線：可選最近 5 分鐘、15 分鐘、1 小時、6 小時、24 小時，或自訂開始／結束時間（台北時間，一次最多 24 小時；自訂範圍不自動更新）。超過 3 分鐘沒新資料會提示；null 與資料中斷會讓曲線斷開。

「匯出 CSV」區可手動填起訖時間，或在曲線上按住拖曳選取時段後直接下載。儀表板也能從下拉選單選擇目前連線中的空氣盒子（記在該瀏覽器）。

### 衣夾 API

| API | 說明 |
| --- | --- |
| `GET /api/v1/clothes/latest` | 最新一筆、資料年齡、MQTT 狀態 |
| `GET /api/v1/clothes/history?start=<ISO時間>&end=<ISO時間>&limit=5000` | 時間範圍內資料，按時間遞增；最多查 24 小時。資料超過 limit 筆時，改回傳每 `bucket_seconds` 秒的平均值，讓整段範圍都看得到（全為 null 的區間仍為 null） |
| `GET /api/v1/clothes/export?start=<ISO時間>&end=<ISO時間>` | 下載原始資料 CSV（不平均，UTF-8 含 BOM，Excel 可直接開）；start、end 皆必填，最長 7 天 |
| `GET /api/v1/clothes/airboxes` | 列出所有空氣盒子與是否連線（5 分鐘內有回報） |
| `GET /api/v1/weather/current` | 固定測站的目前觀測（氣溫、濕度、風速、近 1 小時雨量、今日累積雨量、日照、天氣文字）＋測站所在行政區的逐 3 小時鄉鎮預報；還沒設定測站時 `station` 是 null |
| `GET /api/v1/weather/stations` | 選測站用的清單（氣象署目前有溫度的測站，含縣市、行政區、有沒有天氣描述／日照／雨量計） |
| `GET /api/v1/weather/station`、`POST /api/v1/weather/station` | 目前測站與換站紀錄；換站 `{"station_id":"466920"}`，從現在起生效 |
| `GET /api/v1/weather/stored?start=<ISO時間>&end=<ISO時間>` | 已存進 `weather_obs` 的觀測，每筆用當時的測站（預設最近 24 小時，最長 7 天），附換站紀錄 `stations` 和 `poller` 狀態 |

- CSV 欄位：`time_taipei,timestamp_utc,hx711_raw,ads1115_raw,touch_raw,air_temp_c,air_humi_pct`，再接 8 個戶外欄位 `out_temp_c,out_humi_pct,out_wind_ms,out_rain_1h_mm,out_rain_day_mm,out_sunshine_h,out_sunshine_1h_h,out_radiation_1h_mj`。讀取失敗或沒有資料的值為空白。衣夾只匯出原始計數；公克和歐姆只在網頁顯示，換算公式見下一行。
- 換算公式：重量 g = (hx711_raw − 空勾讀值) ÷ 每克讀值；電阻 Rx = (R ∥ R_in) × ads1115_raw ÷ (開路讀值 − ads1115_raw)。說明和衣夾-01 的校正數值見 [docs/SENSOR-FORMULAS.md](docs/SENSOR-FORMULAS.md)。
- 戶外欄位取 `weather_obs` 裡**當時的固定測站**「該筆衣夾資料當下或之前最近一筆有這個值的觀測」：10 分鐘資料（O-A0003、O-A0002）20 分鐘內有效，逐時資料（O-A0001、CODiS）70 分鐘內有效，超過就留空。
- 空氣盒子溫溼度：`latest`、`history` 會附上 `air`；CSV 的 `air_temp_c`、`air_humi_pct` 取「該筆衣夾資料當下或之前、5 分鐘內最近一筆」空氣盒子讀值，超過 5 分鐘沒有讀值則留空。
- 預設配對最近有回報的空氣盒子；可用 `.env` 的 `CLOTHES_AIRBOX_ID` 指定，或在 API 加 `?airbox=<device_id>`。
- DB 無法讀取時回傳 503，不以假資料或記憶體資料冒充成功。

### 資料庫

- 衣夾資料存在獨立的 `clothes_raw` 表；server 啟動時自動建立表與索引，也附上 `db/migrations/001_clothes_raw.sql`。原有空氣資料表與 MQTT topics 保留。
- PostgreSQL 使用 Docker volume，重新啟動、切換開發／正式模式都會保留資料。
- 戶外觀測存在 `weather_obs`（`db/migrations/012_weather_obs.sql`），固定測站與換站紀錄在 `weather_stations`（`013_weather_stations.sql`），見下一節。
- 本機 5432 被其他程式佔用時，可臨時改 port：`POSTGRES_PORT=5433 make up`。

### 自動判斷晾衣（開始、乾了、結束）

掛上濕衣服會自動開始晾衣，乾了會通知，收下會自動結束（也可以手動）。只看實體衣夾，而且要有重量校正；判斷在後端做，網頁沒開也會跑。詳細規則和驗證結果見 [docs/DRY-DETECTION.md](docs/DRY-DETECTION.md)。

**開始**

1. 重量突然變化超過 25 g 並穩定下來 → 掛上後約 5–8 分鐘，首頁顯示「偵測到掛上衣服，確認中」（還不是晾衣紀錄）。
2. 掛上後 40 分鐘內重量有在變輕（< −2.5 g/h）→ 是濕衣服，建立晾衣，開始時間算掛上那一分鐘，衣物先是「未指定」。沒在變輕（乾衣服）或 40 分鐘內又拿走 → 不建立。

**乾了**（條件都要連續 10 分鐘成立）

- 第 1 階段「差不多乾了」：重量幾乎不再下降。
  - 有剛掛上時的重量：已少了至少 10 g，且每小時減少的量不到已減少總量的 3%。
  - 沒有剛掛上時的重量：速度降到乾得最快時的 10% 以下（前 60 分鐘在滴水，不算）。
- 第 2 階段「乾透了」：第 1 階段之後，電阻 ≥ 8.4 MΩ 或電容讀值穩定，任一個成立。

**結束**

- 收下：重量下降超過 25 g，之後沒在變輕 → 在那一分鐘結束。
- 換掛下一件濕衣服 → 結束上一場，同時開始新的一場。
- 過了第 1 階段記為「已乾」，否則記「提早收起」。開始後 60 分鐘內的跳動不算；超過 72 小時不再判斷，請手動結束。

### 乾燥預測

晾衣中的預計乾燥時間和剩餘水分由選用的預測服務（`predictor/`，Python）依重量每分鐘更新：有紀錄或量過乾重的衣物用 EKF，新衣物用隨機森林。`make up` 不會啟動它：

```bash
make up-predict                 # 啟動
docker compose stop predictor   # 停用
```

沒有預測服務時，網站用起始估計（這件衣物過去的平均乾燥時間，第一次晾用材質預設值），其他功能照常。設定頁的「即時預測」可以不停服務就關掉。新衣物到衣物詳細頁「量乾重」，預測會更準。

**啟動不用訓練**：隨機森林已經用實驗的 10 場種子資料訓練好（`predictor/models/rf-seed.joblib`，驗證誤差 1.91 小時），第一次啟動直接用。**重新訓練預設只有手動**：在設定頁「乾燥預測」按「立即重新訓練」（加上資料庫累積的有效紀錄），或自己開啟「每天固定訓練」、「有新紀錄後」訓練。

#### 怎麼通訊

predictor 和 app **不直接呼叫對方**，沒有 HTTP 或 MQTT，兩邊只透過 PostgreSQL 交換資料：

| 誰 → 誰 | 方式 | 內容 |
| --- | --- | --- |
| ESP32 → app | MQTT（Mosquitto，主題 `clothes/<MAC>/raw`，QoS 1） | 約每分鐘一筆原始讀值（有人碰衣夾時每 10 秒），app 存進 `clothes_raw` |
| predictor → PostgreSQL | psycopg 直接連線（`DATABASE_URL`），每 60 秒一輪 | **讀**：`drying_sessions`、`garments`、`clothes_raw`、衣夾校正（`clip_scales`、`clip_dividers`）、`app_settings`、`predictor_requests`；**寫**：`session_predictions`、`session_labels`、`predict_models`、`predictor_status`、`predictor_requests` 的結果欄位 |
| app → PostgreSQL | Bun.sql | 建立所有資料表；讀最新預測，加到 API 回傳的 `live` 欄位；手動訓練時新增 `predictor_requests` |
| app → 網頁 | 全站唯一的 WebSocket `/ws`（登入 cookie） | app 每 20 秒讀一次預測服務的表（`predictionWatch.ts`），有變化才送 `prediction_changed`；網頁收到才重新 `GET /clothes/sessions/active` 或 `GET /clothes/prediction/status`，**不輪詢**（見 [docs/REALTIME.md](docs/REALTIME.md)） |

這樣設計的好處：predictor 停掉、當掉或還沒部署時，app 完全不受影響，只是讀到的預測變舊（超過 5 分鐘就退回起始估計）。設定和手動訓練也是寫進資料表，predictor 下一輪開頭讀到才生效，所以最多延遲約 1 分鐘。

#### 每分鐘的預測流程

```mermaid
sequenceDiagram
    autonumber
    participant ESP as ESP32 衣夾
    participant MQ as Mosquitto
    participant App as app（Bun）
    participant DB as PostgreSQL
    participant P as predictor（Python）
    participant Web as 網頁

    loop 約每分鐘（有人碰衣夾時每 10 秒）
        ESP->>MQ: publish clothes/{MAC}/raw
        MQ->>App: 訂閱收到
        App->>DB: INSERT clothes_raw
    end

    loop 每 60 秒一輪
        P->>DB: 讀 app_settings（即時預測開關、自動訓練設定）
        P->>DB: 讀已結束、還沒標註的 dry 紀錄
        P->>DB: INSERT session_labels（有效／無效）
        P->>DB: 讀 predictor_requests（手動訓練）
        Note over P: 啟動時：資料庫有 active 模型就用它，沒有就用預先訓練的 rf-seed.joblib（不訓練）
        opt 有手動訓練要求，或自動訓練時間到（預設關閉）
            P->>P: 訓練隨機森林、交叉驗證
            P->>DB: INSERT predict_models（較好才設成 active）
        end
        opt 即時預測開啟
            P->>DB: 讀晾衣中的紀錄、原始讀值、衣夾校正
            P->>P: 依 chain 選方法（EKF → 隨機森林）
            P->>DB: INSERT session_predictions
        end
        P->>DB: UPSERT predictor_status（心跳、模型、排程、錯誤）
    end

    loop app 每 20 秒檢查預測表（predictionWatch）
        App->>DB: 讀預測服務的表的簽章
        opt 跟上次不一樣
            App-)Web: /ws prediction_changed
        end
    end

    opt 收到 prediction_changed（sessions）
        Web->>App: GET /api/v1/clothes/sessions/active
        App->>DB: 讀晾衣中的紀錄＋各自最新的預測
        alt 預測 5 分鐘內、開關開啟、不是示範資料
            App-->>Web: live = EKF／隨機森林的預測
        else
            App-->>Web: live = 起始估計（baseline）
        end
    end
```

#### 設定與手動重新訓練

```mermaid
sequenceDiagram
    autonumber
    actor U as 使用者
    participant Web as 網頁（設定頁）
    participant App as app（Bun）
    participant DB as PostgreSQL
    participant P as predictor（Python）

    U->>Web: 改「每天固定訓練」或「有新紀錄後」
    Web->>App: PATCH /api/v1/settings
    App->>DB: UPSERT app_settings
    Note over P: 下一輪開頭讀到新設定，重算排程

    U->>Web: 按「立即重新訓練」
    Web->>App: POST /api/v1/clothes/prediction/retrain
    App->>DB: INSERT predictor_requests（已有等待中的就沿用）
    App-->>Web: 201 新增／200 沿用
    P->>DB: 下一輪讀到等待中的要求，填 started_at
    P->>P: 訓練一次（多筆要求共用這次結果）
    P->>DB: 填 done_at、result（模型版本、驗證誤差或錯誤）
    opt 收到 /ws prediction_changed（status）
        Web->>App: GET /api/v1/clothes/prediction/status
        App->>DB: 讀 predictor_status、predict_models、最近 5 筆 predictor_requests
        App-->>Web: 狀態、排程、最近錯誤、訓練結果
    end
```

架構、資料表、標註規則和怎麼換方法見 [docs/PREDICTION.md](docs/PREDICTION.md)。

### 戶外觀測（中央氣象署）

全站用**一個固定測站**，在網頁的「戶外天氣」頁（或設定頁）選，存在資料庫的 `weather_stations`。後端每 5 分鐘向氣象署抓一次，把這個測站（雨量用同站號的雨量計）存進 `weather_obs`，給 CSV、晾衣紀錄的天氣圖和預測訓練用。換站會加一筆紀錄（生效時間 = 換站當下），之前的資料、CSV、圖表仍用當時的測站。還沒選測站或沒設定 `CWA_API_KEY` 時不會抓，app 日誌會警告。

天氣頁的預報用測站所在行政區的鄉鎮預報（F-D0047 系列，每 3 小時一筆），降雨機率 50% 以上的時段標示「不建議晾」。天氣圖示分 7 類，代碼對照見 [docs/WEATHER-CODES.md](docs/WEATHER-CODES.md)。

| 資料集 | 更新 | 存的欄位 |
| --- | --- | --- |
| O-A0003-001 署屬氣象站 | 每 10 分鐘 | 氣溫、濕度、風速（10 分鐘平均）、今日累積雨量、日照時數 `sunshine_h`（今日累計）、天氣文字 |
| O-A0001-001 自動氣象站 | 逐時 | 同上，大多沒有日照與天氣文字 |
| O-A0002-001 自動雨量站 | 每 10 分鐘 | `rain_1h_mm`、`rain_day_mm` |
| CODiS（手動匯入） | 逐時 | 該小時的雨量 `rain_1h_mm`、日照 `sunshine_1h_h`、全天空日射量 `radiation_1h_mj` 等 |

- **開放資料 API 只給最新一筆，沒抓到的時段補不回來。** poller 開始之前（或停機期間）的資料，要到氣象署「氣候觀測資料查詢服務（CODiS）」下載測站的逐時 CSV，用 `make weather-import` 匯入；`station` 要是當時的固定測站，CSV 和圖表才會配到。重複匯入會略過已有的時段。
- 只存晾衣用得到的欄位；風向、氣壓、陣風、紫外線、10 分鐘雨量和原始 JSON 都不存。第一次設定好 `CWA_API_KEY` 後跑 `make weather-check`，確認解析結果不是 null；如果原始欄位有數字但解析是 null，改 `app/src/services/weather/cwa.client.ts` 的欄位路徑。
- `sunshine_h` 是氣象署的 `SunshineDuration`，本日累計小時數（2026-11-30 晚上臺北站是 9.9）；CODiS 的 `sunshine_1h_h` 是該小時的值，兩者分開存。
- 衣服晾在室內時，戶外測站的風和日照影響不大，溫濕度主要看空氣盒子；戶外資料對陽台、戶外晾衣才有意義。

## 專案結構

| 路徑 | 內容 |
| --- | --- |
| `app/` | 後端：Bun + Hono + PostgreSQL + mqtt.js，入口 `app/src/index.ts` |
| `app/src/routes/` | API 路由（`index.ts` 統一掛在 `/api/v1`），衣夾查詢在 `clothes.route.ts` |
| `app/src/services/` | 商業邏輯：衣夾資料的驗證與接收、晾衣、韌體、氣象署 |
| `app/src/db/` | 連線、啟動時建表（`schema/`）、SQL（`repositories/`） |
| `app/tests/` | 後端單元測試（`make test-app`） |
| `predictor/` | 選用的乾燥預測服務（Python），見 [docs/PREDICTION.md](docs/PREDICTION.md) |
| `clothes_predict/` | 預測實驗與演算法核心（`predictor/` 共用），見 [clothes_predict/README.md](clothes_predict/README.md) |
| `web/` | 前端：Vue 3 + Vite + Chart.js |
| `web/src/views/ClothesView.vue` | 衣夾 raw data 儀表板 |
| `db/` | 資料表定義與 migrations |
| `mosquitto/` | MQTT broker 設定 |
| `firmware/esp32-s3/` | 感測器與 MQTT 韌體 |
| `scripts/` | `setup.sh`／`setup.ps1`：建立 `.env`、MQTT 帳密、TLS |
| `tools/` | 整合測試與 MQTT／設定頁驗證工具，見 [tools/README.md](tools/README.md) |
| `docs/` | [MQTT 設定](docs/MQTT.md)、[感測值換算公式](docs/SENSOR-FORMULAS.md)、[自動判斷晾衣](docs/DRY-DETECTION.md)、[乾燥預測](docs/PREDICTION.md)、[天氣代碼對照](docs/WEATHER-CODES.md)、[架構重構計畫](docs/REFACTOR-PLAN.md) |
| `docker-compose.yml` | 正式模式 |
| `docker-compose.dev.yml` | 開發模式疊加檔 |
| `Makefile` | 常用指令 |

