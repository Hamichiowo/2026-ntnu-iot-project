# Android 1.0.2／Web／LINE 驗證紀錄

## 已驗證

- 整合 upstream QR 衣夾認領、新總覽與不指定衣物晾衣。
- 前端型別檢查與正式 build 通過；320／390／1280px LINE 設定與總覽無水平溢位。
- 後端單元測試 186 pass／19 skip／0 fail（DB 測試另跑）；新增天氣 DB 測試亦已在隔離 DB 通過。
- Android assembleRelease、testQaUnitTest、lintQa 通過。
- 正式簽署 APK 1.0.1 升級 1.0.2 保留登入與 WebView 資料。
- 正式 HTTPS、viewer 權限、CSRF 拒絕與登出清除通知通過，臨時帳號已刪除。
- 正式 FCM 測試與 VM 工具的自訂訊息已在簽署版 App 收到，文字完全相同。
- 隔離 QA 的 test／dry／suitable／unsuitable 四種事件均經真實 FCM 收到；重複排入不重複通知，點擊前往正確路由。
- 首次 unsuitable 測試遇到 FCM `UNREGISTERED`；重新註冊模擬器裝置後整套通過。
- 正式備份還原並重複初始化 schema，既有 10 張資料表內容未變。
- 正式 Bot webhook 經 LINE 平台驗證成功；收件人尚未綁定，**尚未驗證真實 LINE push 收訊**。

## 已知限制

後端完整 `tsc --noEmit` 尚有 8 項既有測試型別／跨專案 include 錯誤，位於 bus、drying、drying-day、weather-icon 相關測試；不能宣稱完整後端型別檢查通過。

## VM 操作工具

僅安裝於 VM，使用 root／sudo：

```sh
/opt/ntnu-iot-tools/send-message --user NTNU --check
/opt/ntnu-iot-tools/send-message --user NTNU --message '智慧衣夾通知測試'
/opt/ntnu-iot-tools/send-message --user NTNU --channel app --message 'App 通知測試'
```

預設 `both`，任一通道未完成綁定／裝置授權時不排入。`sent` 代表平台接受，仍需使用者確認手機顯示。每帳號每分鐘最多三次工具發送；訊息不寫 audit log。

展示帳號 `demo-viewer` 為 viewer，已驗證不能管理帳號或修改全站設定；密碼僅保存於 VM 私有 `/opt/ntnu-iot-secrets/demo-account.json`。

APK SHA-256：`2cf50efbfe7bffddc6af3472216e424f2326134f33e194592e200c88cb6ef5eb`。
