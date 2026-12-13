# 資料庫帳號與 Session

帳號、密碼雜湊、角色、登入節流與 Session 由 PostgreSQL 管理。候選照片的提供者與審核者引用 `users.id`；不從照片上傳內容接受使用者身分或訓練標籤。

## 權限與工作階段

- `viewer`：唯讀，可管理自己的密碼／Session、撤回自己先前提供的候選。
- `operator`：另可操作既有設備及衣物資料、提供候選照片。
- `administrator`：另可管理帳號、審核及匯出候選。
- 密碼使用 Argon2id；有效的舊 APR1／bcrypt 雜湊可在登入時升級。新增／重設密碼至少 12 字元，不提供預設管理員密碼。
- Session 與 CSRF token 在 DB 只存 SHA-256，不儲存原始 Cookie。HTTPS 下使用 `__Host-` Cookie、Secure、SameSite=Strict，Session Cookie 為 HttpOnly。
- 閒置上限 8 小時、絕對上限 24 小時；每 15 分鐘輪替 token，保留短暫舊 token 寬限以容納並行請求。每 5 分鐘更新活動時間，每帳號至多 10 個有效工作階段。
- 登出、改密碼、停用／改角色、管理員重設密碼會撤銷相關 Session。登入驗證與建立 Session 共用使用者列鎖，避免重設密碼後又建立使用舊密碼的 Session；本人改密碼使用原雜湊的條件更新，避免覆蓋並行的管理員重設。
- 每小時清理過期 Session、登入節流與舊稽核紀錄。登入請求實際內容限制 4 KiB，不只相信 Content-Length。

## 首次啟用或從舊版升級

**先備份 DB 並確認可還原，不要刪除資料庫 volume。** 已使用 DB 帳號的環境會保留有效帳號與資料；只有仍使用環境變數／htpasswd 登入的環境需要先建立 DB 管理員。舊的記憶體 Session 不會搬移，使用者需重新登入。

1. 依 `.env.example` 設定 DB、MQTT 等服務設定。`ADMIN_USERNAME`、`ADMIN_PASSWORD_HASH`、`ADMIN_HTPASSWD_FILE`、`ADMIN_PASSWORD_UPGRADE_FILE` 不再作為正式登入來源。
2. 建立 app image 並啟動 PostgreSQL。`db/init.sql` 不再寫入明文預設帳號；啟動會套用冪等 schema，無有效 DB 管理員時 app 拒絕啟動。
3. 透過不回顯的互動輸入建立管理員（Bash 範例，請在受控終端執行）：

```bash
docker compose build app
docker compose up -d postgres
read -r -p 'Administrator username: ' BOOTSTRAP_ADMIN_USERNAME
read -r -s -p 'Administrator password (12+ characters): ' BOOTSTRAP_ADMIN_PASSWORD
export BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_PASSWORD
docker compose run --rm --no-deps \
  -e BOOTSTRAP_ADMIN_USERNAME -e BOOTSTRAP_ADMIN_PASSWORD \
  app bun run scripts/bootstrap-admin.ts
unset BOOTSTRAP_ADMIN_USERNAME BOOTSTRAP_ADMIN_PASSWORD
docker compose up -d app web candidate-av candidate-image-guard
```

**Bootstrap 是管理員復原操作，不是一般新增帳號。** 它會停用其他管理員、啟用指定帳號並撤銷全部既有 Session；僅於首次啟用或確定要復原管理員時執行。日常新增、停用、改角色與重設密碼請用設定頁。

HTTP 的本機隔離測試才設定 `AUTH_COOKIE_SECURE=false`；正式 HTTPS 必須維持 true。環境變數與互動輸入仍須視為機密，不放入 Git、PR 描述、日誌或公開終端輸出。

## 驗證

- `cd app && bun test`：純邏輯及 API 邊界；沒有測試 DB 時 DB 整合案例跳過。
- 在可丟棄的獨立 DB 上，同時設定 `DATABASE_URL`、`TEST_DATABASE_URL` 再執行 `bun test tests/auth-db.test.ts`。測試會建立測試帳號，**不可指向正式 DB**。
- 驗證保留現有使用者、登入與 CSRF、viewer 拒絕寫入、Session 輪替／撤銷、最後一個管理員保護及候選本人權限。
