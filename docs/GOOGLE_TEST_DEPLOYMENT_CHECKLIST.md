# Google Sheets／Drive 隔離測試部署與人工驗收

## 當前部署邊界

`.github/workflows/pages.yml` 在 pull request 只執行驗證，只有 push 到 `main` 才會上傳與部署 GitHub Pages。這個 repository 沒有 PR preview；任何把測試設定放進現有 Pages artifact 的做法都可能影響正式站，因此不可直接使用。

安全的測試部署方案是另建一個 GitHub repository（例如 `my-pharmacy-google-test`）並啟用它自己的 Pages，或由維護者建立具備獨立 Pages environment 的組織級 preview workflow。測試站不能使用正式 OAuth client、正式 API key 或正式 Google resource ID。

## GitHub Actions Variables

在獨立測試 repository 的 **Settings → Secrets and variables → Actions → Variables** 建立以下 repository variables：

- `MY_PHARMACY_OAUTH_CLIENT_ID`
- `MY_PHARMACY_PUBLIC_SHEETS_API_KEY`
- `MY_PHARMACY_PRIVATE_SPREADSHEET_ID`
- `MY_PHARMACY_PUBLIC_SPREADSHEET_ID`
- `MY_PHARMACY_IMAGE_FOLDER_ID`
- `MY_PHARMACY_BACKUP_FOLDER_ID`
- `MY_PHARMACY_TEACHER_ALLOWLIST`（逗號分隔）

這些值會出現在編譯後靜態檔案，不是 secret。OAuth client secret、service account JSON／私鑰、access token、refresh token 一律不得建立為此前端的 variable 或 secret。

建置前執行 `npm run google:write-config`，會產生已被 `.gitignore` 排除的 `public/my-pharmacy-config.json`；接著執行 `npm run build`。不要將產生的設定檔 commit 到任何 repository。

## 測試部署前檢查

- 測試 Pages base path 與 Vite `base` 完全相同，所有直接連結都以該 path 產生。
- OAuth Web client 的 Authorized JavaScript origins 只加測試站 origin（origin 不含 path）與必要的 localhost origin。GIS popup token flow 不需要憑空新增 redirect URI。
- Browser API key 的 Application restrictions 為 **Websites**，HTTP referrer 只允許測試 Pages URL pattern；API restrictions 只允許 Google Sheets API。
- 六個 ID 全數屬於新建的測試資源，不是正式資源；資料不含個資。
- 私人 Sheet、圖片資料夾、備份資料夾只分享給核准測試教師；公開 Sheet 只有唯讀 `anyone with the link`。
- 部署來源是功能分支的特定 commit，不是 `main`；測試站回復方式是重新部署前一個通過驗證的 artifact，或關閉測試 Pages。
- 解壓 artifact 後搜尋 `client_secret`、`private_key`、`refresh_token`、`access_token`、`BEGIN PRIVATE KEY`；任一命中就停止部署。
- 以未設定 Google config 的 build 先驗證學生舊資料可繼續載入，管理頁會顯示安全停止訊息。

## Google Cloud Console 與測試資源

1. 前往 **Google Cloud Console → Select a project → New Project**，建立只用於 My Pharmacy 測試的 project。在 **IAM & Admin → IAM → Grant access** 加入至少兩位可信任管理者；依單位政策給最小可維護角色，不分享個人密碼或 2FA。
2. 在 **APIs & Services → Library** 啟用 **Google Sheets API** 與 **Google Drive API**。
3. 在 **Google Auth Platform → Branding / Audience / Data Access** 設定同意畫面。只有所有教師都屬於同一 Workspace 且組織允許時才選 Internal；否則選 External，並先在 Audience 加入測試帳號。
4. 在 **Data Access** 核對 scope：`openid`、`email`、`https://www.googleapis.com/auth/spreadsheets`、`https://www.googleapis.com/auth/drive.file`。不加 `drive`、service-account 或 domain-wide delegation。
5. 在 **Clients → Create Client → Web application** 建立測試 client。Authorized JavaScript origins 填測試 Pages origin；popup token flow 不添加不存在的 redirect URI。
6. 在 **APIs & Services → Credentials → Create credentials → API key** 建立測試 browser key。Application restrictions 選 Websites 並限定測試 URL；API restrictions 限 Google Sheets API。
7. 在專案持有的測試 Google Drive 建立兩份空白 Sheet、一個私人圖片資料夾、一個私人備份資料夾。內容僅用 mock／合成資料。
8. 私人資源只給核准教師 editor；公開發布 Sheet 設為 anyone-with-link viewer，不給公開編輯。圖片資料夾保持私人，只在發布單張圖片時加 reader permission。
9. 依 `src/google/schema.ts` 建立工作表與表頭；執行 schema 及 mock seed 後核對表數、列數、ID 與公開讀取。不執行正式 migration seed。
10. **在這裡暫停**：現有原型沒有 Google Picker，手動建立的四個 Drive 資源不一定已授權給 `drive.file` app。在補上 Picker／app bootstrap 或經校方審查改用更廣 scope 前，不可宣稱真實 OAuth／Drive 驗收通過。

## 人工驗收矩陣

在 Picker／bootstrap 阻擋解除後，使用兩個核准教師帳號、一個未核准帳號與兩台裝置驗證：

- 白名單是 UI gate；實際私人讀寫由 Drive／Sheets ACL 拒絕。未授權帳號在白名單與 ACL 兩層都要失敗。
- 兩台裝置讀到同一草稿；同時修改會命中 optimistic-lock 衝突，不會靜默覆寫。
- 案例、藥品、教案、評量儲存／發布／讀回／停用／重啟；核對固定題序、抽題數、OTC／RX 數量、code、link、QR。
- Excel 四表與兩表預覽；檢查 sheet／row／field 錯誤、重複、衝突與不會半套啟用。
- IndexedDB 搬移在確認前不寫雲端，寫入後核對 ID／code／count；因案例與教案是兩個獨立 generation，中途失敗恢復仍需實測。
- Drive JSON 備份的 SHA-256，並還原到另一份測試 Sheet，不在原檔直接覆寫。
- 圖片在草稿時私人，發布後可跨帳號匿名讀取；故意使發布失敗後核對新 permission 已撤銷。若 Workspace 禁止對外公開，列為組織政策阻擋。
- 匿名學生只能看到已發布表；答案可被檢視，文案維持「課堂練習」。
- 70 裝置測試只打測試 project，先記錄 batchGet 是每位學生一次，再記錄 429／5xx、退避次數、頁面快取與 Cloud Console quota。
- 目前 QR 使用 `api.qrserver.com`，第三方只應收到公開學生 URL。若校方不允許，正式切換前必須改為本地 QR 套件。

## 正式切換前需另行批准

以下步驟會觸及正式資源，未取得維護者明確批准不得執行：建立／分享正式 Sheets 與 Drive folder、建立正式 OAuth client／API key、把正式資源 ID 注入 Pages、執行正式 seed／IndexedDB migration、改變正式 ACL／圖片 permission、切換正式代碼索引、部署 `main` 或合併 PR。
