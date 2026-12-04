# Google Sheets／Drive 隔離測試部署與人工驗收

## 當前部署邊界

`.github/workflows/pages.yml` 在 pull request 只執行驗證，只有 push 到 `main` 才會上傳與部署正式 GitHub Pages。不可把測試 OAuth、API key 或 Google resource ID 注入該 workflow。

`.github/workflows/google-test-pages.yml` 是手動觸發的隔離部署：它只接受明確輸入 `TEST_ONLY`，建置 `environment: test` 的 artifact，並以只對另一個 repository 有寫入權的 deploy key 推送到該測試 repository 的 `gh-pages` 分支。workflow 會拒絕目前正式 repository 作為目的地，也不使用正式 Pages 的 `pages: write` 權限。測試 repository 必須預先建立 `gh-pages` 分支並在自己的 **Settings → Pages** 選取該分支。

## GitHub Actions Variables

在本 repository 建立 GitHub Environment `google-test-pages`，建議加 required reviewer。於該 environment 的 **Variables** 建立：

- `TEST_PAGES_REPOSITORY`：獨立測試 repo，例如 `mypharmacytmu/my-pharmacy-google-test`，不得是 `mypharmacytmu/my-pharmacy`。
- `TEST_PAGES_URL`：獨立測試 Pages URL。
- `TEST_PAGES_BRANCH`：建議 `gh-pages`。
- `TEST_GOOGLE_PROJECT_NUMBER`：測試 Cloud project number，供 Picker `setAppId` 使用。
- `TEST_GOOGLE_OAUTH_CLIENT_ID`
- `TEST_GOOGLE_BROWSER_API_KEY`
- `TEST_PRIVATE_SPREADSHEET_ID`、`TEST_PUBLIC_SPREADSHEET_ID`、`TEST_IMAGE_FOLDER_ID`、`TEST_BACKUP_FOLDER_ID`：第一次可留空，讓管理頁建立測試資源；建立後回填並重新部署。
- `TEST_TEACHER_ALLOWLIST`（逗號分隔）

於同一 environment 的 **Secret** 建立 `TEST_PAGES_DEPLOY_KEY`：它只能是獨立測試 repository 的 write-enabled deploy key，不得能寫正式 repository。Cloud project number、OAuth client ID、browser key、resource ID 與白名單會出現在編譯後靜態檔案，不是 secret。OAuth client secret、service account JSON／私鑰、Google access token、refresh token 一律不得建立為此前端的 variable 或 secret。

在 **Actions → Build and deploy isolated Google test site → Run workflow** 輸入 `TEST_ONLY`。workflow 會執行測試、依目的 repo 計算 Vite base path、產生已被 `.gitignore` 排除的設定檔、掃描 artifact 中的 secret-like 字串，保留 7 天 build artifact，經 environment 核准後才以 fast-forward commit 更新測試 repo；不會 force push。

## 測試部署前檢查

- 測試 Pages base path 與 Vite `base` 完全相同，所有直接連結都以該 path 產生。
- OAuth Web client 的 Authorized JavaScript origins 只加測試站 origin（origin 不含 path）與必要的 localhost origin。GIS popup token flow 不需要憑空新增 redirect URI。
- Browser API key 的 Application restrictions 為 **Websites**，HTTP referrer 只允許測試 Pages URL pattern；API restrictions 只允許 Google Picker API 與 Google Sheets API。Drive API 由教師 OAuth token 授權，不靠 browser key。不要使用未限制的 key。
- 六個 ID 全數屬於新建的測試資源，不是正式資源；資料不含個資。
- 私人 Sheet、圖片資料夾、備份資料夾只分享給核准測試教師；公開 Sheet 只有唯讀 `anyone with the link`。
- 部署目的地是獨立測試 repo；回復方式是在該 repo 將 `gh-pages` revert 到前一個部署 commit，或關閉該測試 repo Pages。不要修改正式 Pages source。
- 解壓 artifact 後搜尋具有實際值的 `client_secret`／`private_key`／refresh 或 access token 欄位，以及 `GOCSPX-`、`ya29.`、GitHub token 與 `BEGIN PRIVATE KEY` 憑證特徵；任一命中就停止部署。單純出現在前端 OAuth 型別中的 `access_token` 欄位名稱不是憑證值。
- 以未設定 Google config 的 build 先驗證學生舊資料可繼續載入，管理頁會顯示安全停止訊息。

## Google Cloud Console 與測試資源

1. 前往 **Google Cloud Console → Select a project → New Project**，建立只用於 My Pharmacy 測試的 project。在 **IAM & Admin → IAM → Grant access** 加入至少兩位可信任管理者；依單位政策給最小可維護角色，不分享個人密碼或 2FA。
2. 在 **APIs & Services → Library** 啟用 **Google Sheets API** 與 **Google Drive API**。
3. 在 **Google Auth Platform → Branding / Audience / Data Access** 設定同意畫面。只有所有教師都屬於同一 Workspace 且組織允許時才選 Internal；否則選 External，並先在 Audience 加入測試帳號。
4. 在 **Data Access** 核對 scope：`openid`、`email`、`https://www.googleapis.com/auth/drive.file`。不加全域 `drive`、所有試算表的 `spreadsheets`、service-account 或 domain-wide delegation；Sheets API 只操作 Picker／應用建立而獲授權的測試檔案。若隔離測試證明 Google 政策另要求 scope，先記錄失敗證據與 OAuth 影響，不得直接擴大正式權限。
5. 在 **Clients → Create Client → Web application** 建立測試 client。Authorized JavaScript origins 填測試 Pages origin；popup token flow 不添加不存在的 redirect URI。
6. 在 **APIs & Services → Credentials → Create credentials → API key** 建立測試 browser key。Application restrictions 選 Websites 並限定測試 URL；API restrictions 只允許 Google Picker API 與 Google Sheets API。
7. 在 **APIs & Services → Library** 另啟用 **Google Picker API**。Cloud project number 可在 project dashboard 取得，與 OAuth client ID 不同。
8. 首次部署可將四個 resource ID 留空。使用核准測試教師登入後，勾選「我確認目前使用獨立測試 Google Cloud project」並由應用建立 TEST 資源；或先手動建立四個空白測試資源，再逐一由 Picker 選取。Picker 路徑不會自動改寫既有試算表內容。
9. 應用建立路徑會產生 schema、將公開發布 Sheet 設為 anyone-with-link viewer，圖片與備份資料夾保持私人，並以 OAuth／API key 讀回核對。若 Workspace 禁止對外分享，流程會失敗且不得宣稱學生端已可讀。
10. 將畫面輸出的四個 ID 回填 `TEST_*` environment variables，重新部署，再用第二位管理者與匿名瀏覽器核對。只使用 mock／合成資料，不執行正式 migration seed。

## 人工驗收矩陣

使用兩個核准教師帳號、一個未核准帳號與兩台裝置驗證：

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
