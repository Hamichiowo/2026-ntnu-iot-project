# 共用「智慧衣夾」LINE Bot

所有帳號（包括 viewer）加入同一個 Bot，各自綁定自己的 LINE 收件人與通知偏好。一般使用者不需 Token／Secret。Android 1.0.2 的 WebView 與網站共用此設定畫面，無須重裝 APK。

## 使用者設定

1. 登入自己的網站／App 帳號，進入「系統設定 → LINE 通知」。
2. 按「加入 LINE Bot 好友」。
3. 按「產生 10 分鐘綁定碼」，在 Bot 的一對一聊天室傳送完整 `綁定 …` 指令。
4. 收到確認後按「重新整理 LINE 狀態」，儲存通知偏好，再按「傳送 LINE 測試通知」。

綁定碼只能使用一次，30 秒內不能重發，勿分享。一個 LINE 帳號只能綁一個網站帳號；切換前先登入原網站帳號解除綁定。群組／聊天室不能綁定。解除或封鎖只影響自己的連線，不影響其他人。

## 管理員設定

只有 administrator 看得到「管理員：共用 LINE Bot 設定」，後端亦限制所有憑證管理操作。

1. 在該區填入同一 Messaging API Channel 的 access token 與 secret，按「儲存共用 Bot」。
2. 按「設定並驗證共用 Webhook」。
3. 在 LINE Developers 開啟 **Use webhook**，並關閉不需要的自動回應。

Bot 顯示名稱與好友連結來自 LINE `/v2/bot/info`。官方帳號實際名稱需在 LINE Official Account Manager 修改；系統設定 Bot 時讀取平台名稱。

更新同一 Bot 的憑證保留收件人，但取消待發佇列／綁定碼，並需重新驗證 webhook；更換不同 Bot 時清除所有舊收件人，因為 LINE user ID 為 Channel／Provider 範圍資料。

## 部署與遷移

- `line_shared_bot` 單列保存加密憑證及全站 webhook UUID，使用獨立的加密用途標記；`user_line_connections` 保存每個網站帳號的收件人與偏好。
- `028_shared_line_bot.sql` 只變更 schema，不自行選用某個使用者的 Token。遷移需明確執行 `migrateSharedLineBot(administratorUserId)`，將指定管理員原設定重新加密到共用表。
- 遷移沿用原 webhook UUID，保留同一 Bot 的既有收件人；舊憑證資料保留加密狀態供回復，但新發送流程不再讀取它。
- VM 保持 `LINE_PUBLIC_ORIGIN=https://iot-web.hamichi.tw` 與既有 `LINE_BOT_TOKEN_ENCRYPTION_KEY`。
- Tunnel 維持指向 `http://127.0.0.1:8088`；全站只用一個 `/api/v1/integrations/line/webhook/<UUID>`。
- Webhook 依原始本文驗證簽章與 Bot destination，綁定帳號從伺服器保存的碼雜湊決定，不能由前端任意指定 user ID 或 LINE ID。

## 通知規則

- App 與 LINE 共用三種文字：衣物已乾、適合晾衣、不適合晾衣。各通道仍有獨立開關與授權，不保證同時到達。
- 已乾通知只發給管理員指定的衣夾擁有者，且歸屬需早於該次晾衣開始；未指定、示範、移除、已結束或綁定前的事件不補發。
- 天氣僅台北時間 08:00–18:00，資料與未來三小時預報完整有效才判斷；各類每日最多一次，缺漏／過期／夜間不當成不適合。
- 發送交易重新檢查帳號、共用 Bot、個人綁定、偏好與衣夾歸屬；鎖住相關資料直到最多 5 秒的 provider 提交。
- 共用 Bot 憑證變更與綁定在 DB 鎖下序列化，避免佇列寄給重綁後的新收件人；相同 LINE ID 的並行綁定最多一個成功。
- LINE 使用穩定 `X-Line-Retry-Key`；2xx 或帶 accepted-request header 的 409 代表平台接受，不代表使用者已讀。401／403 停用該連線，其他帳號的綁定不會被解除。

## VM 測試工具

```sh
sudo /opt/ntnu-iot-tools/send-message --user NTNU --check
sudo /opt/ntnu-iot-tools/send-message --user NTNU --message '智慧衣夾通知測試'
sudo /opt/ntnu-iot-tools/send-message --user demo-viewer --channel line --message '展示帳號通知測試'
```

預設 `both`：任一通道未就緒則不排入。指定 `line` 或 `app` 可個別測試；工具只對指定網站帳號發送，不群發。`sent` 仍須由使用者確認收訊。
