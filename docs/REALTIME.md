# 即時通訊：REST + 單一 WebSocket（`/ws`）

全站只用兩種通訊方式：

| 用途 | 方式 |
| --- | --- |
| 進入頁面的初始資料、歷史查詢、CSV 匯出、所有寫入（CRUD） | REST `/api/v1/*` |
| 即時狀態與感測值的增量更新 | WebSocket `/ws`，整個網頁只開**一條** |

不使用 SSE（同網域 HTTP/1.1 只有 6 條連線，而且 `/ws` 已經有 nginx proxy），也不加額外套件。

## 原則

1. **先 REST、再 WS**：頁面進來時用 REST 載入一次，之後只靠 `/ws` 的訊息更新。不輪詢。
2. **沒有新資料，畫面就不動**：衣夾曲線的時間窗只在收到新讀值時往後移，不會隨時間自己滑動。
3. **WS 只是通知**：訊息只送已經**寫進資料庫之後**的東西（例如 `clothes_raw` 是存進 `clothes_raw` 表之後才送），所以畫面上不會出現資料庫裡沒有的值。寫入失敗（400／404／409／503）不會送任何訊息。
4. **斷線會漏訊息**：伺服器不重送。前端在重新連上時（`onReconnect`）重新用 REST 載入目前畫面的資料補齊。
5. **「資料中斷」用本地計時器判斷**：最新讀值的時間距今超過 `stale_after_ms`（`GET /clothes/latest` 給的值，目前 3 分鐘）就顯示資料中斷，不發請求。時間用伺服器時鐘換算（`server_time` 和瀏覽器時間的差）。

## 連線

- `ws(s)://<host>/ws`，需要登入的 session cookie（和 REST 一樣）；沒有 session 回 401。
- 連上後伺服器先送 `{"type":"welcome","message":"Connected to MAPS6 Realtime Stream"}`。
- 前端 `web/src/realtime/wsClient.ts`：
  - `subscribe(type, handler)` 訂閱一種訊息（`'*'` = 全部），回傳取消訂閱的函式。
  - `onReconnect(handler)` 每次斷線後重新連上時呼叫（第一次連線不呼叫，因為頁面本來就會用 REST 載入）。
  - `connected` 是否連著（Vue ref）。
  - 第一個訂閱者出現時才連線；最後一個離開 10 秒後關閉（換頁不會斷了又連）。
  - 斷線後重連的等待時間 1 s → 2 s → 4 s … 最多 30 s，連上後重設。
- 元件裡要「收到任何訊息就做某事」可以用 `composables/useWebSocket.ts`（掛載期間訂閱 `'*'`）。

## 訊息格式

每則訊息都是 JSON 物件，`type` 決定其餘欄位。時間都是 ISO 8601 UTC。

### 衣夾

#### `clothes_raw`：一筆衣夾讀值，存進 `clothes_raw` 之後送出

```json
{
  "type": "clothes_raw",
  "clip_id": "6f1c…（衣夾 UUID）",
  "id": "123456",
  "timestamp": "2026-12-05T09:00:00.000Z",
  "hx711_raw": 105836,
  "ads1115_raw": 1234,
  "touch_raw": 5678
}
```

- `id` 是 `clothes_raw.id`（bigint，用字串），一筆比一筆大，前端用它去重複（REST 和 WS 都拿到同一筆時）。
- `timestamp` 是後端收到 MQTT 訊息的時間，和 `GET /clothes/latest`、`/history` 的一樣。
- 欄位和 MQTT 內容一樣，讀取失敗是 `null`。

#### `firmware_update`：韌體狀態有變

```json
{ "type": "firmware_update", "reason": "report", "clip_id": "6f1c…", "timestamp": "…" }
```

`reason`：`report`（衣夾在 `clothes/<id>/fw` 回報）、`rollout`（排了更新）、`cancel`（取消一筆更新）、`upload`（上傳了新映像檔，`clip_id` 是 `null`）。只是通知，收到後重新 `GET /api/v1/clothes/firmware`。

#### `drying_changed`：衣夾、衣物、晾衣有寫入

```json
{ "type": "drying_changed", "entity": "session", "action": "create", "id": "…", "timestamp": "…" }
```

| `entity` | 什麼時候 |
| --- | --- |
| `clip` | 改衣夾設定、刪示範衣夾、新增／刪除分壓電阻或重量校正、新的裝置第一次回報（新增或接手衣夾，`action: create`） |
| `garment` | 新增、修改、刪除衣物，設定或清除乾重 |
| `session` | 開始晾衣（`create`）、更換衣物、結束、修改紀錄（`update`）、取消或刪除紀錄（`delete`）；自動判斷乾燥（`dryWatch.ts`）自動開始（`create`）、記下第 1／2 階段或自動結束（`update`）也會送 |
| `demo` | 重設示範資料（`id` 是 `null`） |
| `notice` | 自動判斷乾燥產生新通知（`create`，`id` 是 `null`）、通知標成已讀（`update`）。收到後重新 `GET /api/v1/clothes/notices?unread=1`（`composables/useNotices.ts`） |

給其他分頁同步用，不帶資料：收到後重新載入自己顯示的清單。

#### `prediction_changed`：預測服務寫了新東西

```json
{ "type": "prediction_changed", "sessions": true, "status": false, "timestamp": "…" }
```

預測服務（`predictor/`）直接寫資料庫，app 不知道它什麼時候寫，所以 app 每 20 秒讀一次預測服務的表（`services/clothes/predictionWatch.ts`），跟上次不一樣才送：

| 欄位 | `true` 的時候 | 收到後 |
| --- | --- | --- |
| `sessions` | 有新的預測、某筆晾衣的預測超過 5 分鐘變回起始估計、`prediction_enabled` 改了 | 重新載入晾衣中的紀錄（`live`）；單筆紀錄頁重新讀 `/sessions/:id/prediction` |
| `status` | 預測服務回報（約每分鐘）、它上線或離線（超過 3 分鐘沒回報）、重新訓練的請求有進度 | 重新讀 `GET /clothes/prediction/status` |

讀不到資料庫時跳過，不送。這是後端讀資料庫，前端仍然不輪詢。

### 空氣盒子（MAPS，原有）

| `type` | 內容 |
| --- | --- |
| `sensor` | `device_id`、`timestamp`、`sensor`（和 MQTT `MAPS/<id>/sensor` 的 `sensor` 一樣，例如 `temp`、`humi`、`pm25_ae`…） |
| `status` | `device_id`、`version`、`uptime_sec`、`network`、`modules` |
| `online` | `device_id`、`online`（`true`／`false`）、`timestamp` |
| `command_ack` | `device_id`、`action`、`success`、`timestamp` |

## 後端

- 事件在 `app/src/lib/event-bus.ts`（`EventMap` 有型別）。
- 送出的地方：`services/clothes/ingest.service.ts`（`clothes_raw`、還沒認領的新衣夾第一筆訊息的 `drying_changed`）、`services/clothes/claims.service.ts`（認領後的 `drying_changed`）、`services/clothes/firmware.service.ts`（`firmware_update`）、`services/clothes/events.ts` 的 `announceDryingChange()`（晾衣、衣物、乾重、衣夾、示範資料的 service 在寫入成功後呼叫）、`services/clothes/predictionWatch.ts`（`prediction_changed`）、`services/clothes/dryWatch.ts`、`notices.service.ts`（自動判斷乾燥的 `session`、`notice`）、`services/mqtt/subscriber.ts`（空氣盒子）。
- `app/src/ws/broadcaster.ts` 把事件轉成上面的訊息送給所有連線。已經關閉或送出失敗的連線會被移除，不影響其他連線。
- 新增事件：在 `EventMap` 加型別 → service 寫入成功後 `emit` → broadcaster 加一行 → 這份文件和 `wsClient.ts` 的 `MessageMap` 加上格式。
