# Google Sheets／Drive 正式部署與交接清單

本清單描述正式切換。本次使用者明確指定不建立隔離 Google 測試資源，直接使用正式公用試算表；仍須通過 GitHub PR 自動驗證。PR 合併與正式部署由使用者／維護者操作，不由本次程式修改代為執行。

## 部署模型與公開設定

GitHub Environment Variables 是整個部署環境共用的前端設定，不是每位教師各自填寫的設定。`.github/workflows/pages.yml` 的 PR／一般 verify job 不讀 production variables；只有 `main` push 全部驗證通過後，`build-production` 才進入受保護的 `production` Environment，產生公開設定、重新 build、掃描 secret-like 內容並上傳 Pages artifact。正式 workflow 與只讀 `TEST_*` 的隔離測試 workflow 不共用值。

在 **GitHub repository → Settings → Environments → production** 設定 required reviewers 與下列 Environment Variables。這些值全部會出現在靜態 artifact，可被訪客看見；不得在此放 client secret、access／refresh token、service-account JSON 或私鑰。

| Variable | 來源 | 用途 |
| --- | --- | --- |
| `PROD_GOOGLE_PROJECT_NUMBER` | Google Cloud project dashboard | Picker `setAppId` |
| `PROD_GOOGLE_OAUTH_CLIENT_ID` | Google Auth Platform Web client | GIS popup token client；公開識別碼 |
| `PROD_GOOGLE_BROWSER_API_KEY` | 受 HTTP referrer 與 API 限制的 browser key | 公開 Sheets reader、Picker |
| `PROD_PRIVATE_SPREADSHEET_ID` | 私人主資料庫 URL | 教師草稿；實際權限由 ACL 控制 |
| `PROD_PUBLIC_SPREADSHEET_ID` | 公開發布資料庫 URL | 學生只讀已發布資料 |
| `PROD_IMAGE_FOLDER_ID` | 私人圖片資料夾 URL | 私人草稿圖片與發布個檔權限 |
| `PROD_BACKUP_FOLDER_ID` | 私人備份資料夾 URL | 版本化 JSON／XLSX 備份 |
| `PROD_TEACHER_ALLOWLIST` | 管理者核准 email，逗號分隔 | 管理 UI 額外閘門，不取代 ACL |

workflow 將上列值對應到設定產生器實際要求的 `MY_PHARMACY_GOOGLE_PROJECT_NUMBER`、`MY_PHARMACY_OAUTH_CLIENT_ID`、`MY_PHARMACY_PUBLIC_SHEETS_API_KEY`、`MY_PHARMACY_PRIVATE_SPREADSHEET_ID`、`MY_PHARMACY_PUBLIC_SPREADSHEET_ID`、`MY_PHARMACY_IMAGE_FOLDER_ID`、`MY_PHARMACY_BACKUP_FOLDER_ID`、`MY_PHARMACY_TEACHER_ALLOWLIST`；環境固定為 `production`。不要把產生的 `public/my-pharmacy-config.json` 提交到 Git。

## Google Cloud 與資源持有

- 啟用 Google Drive API、Google Sheets API、Google Picker API。OAuth Web client 的 Authorized JavaScript origins 加正式 Pages origin（不含 path）；GIS popup flow 不需虛構 redirect URI。
- OAuth scopes 固定為 `openid`、`email`、`drive.file`。只有所有教師都在同一 Workspace 且組織政策確認時選 Internal；其他情況選 External。Audience 為 Testing 時，每位教師還必須加入 Test users。
- Browser key 設為 Websites，HTTP referrer 限正式 Pages pattern；API restrictions 只允許 Sheets API 與 Picker API。Drive API 寫入靠短效 OAuth token，不靠 key。
- 有 Shared Drive 時由單位持有並至少指定兩位可管理內容的人；沒有時使用專案專用 Google 帳號持有，至少兩位可信任管理者具 Cloud project 管理及四個 Drive 資源的交接能力。不得依賴即將離職者私人帳號。
- 私人主資料庫、圖片、備份只分享核准教師／管理者；公開發布 Sheet 僅讀公開，教師另需編輯權。圖片資料夾本身保持私人，只有發布引用檔案個別公開。
- 若任何 OAuth client secret 曾貼入對話、程式、log 或 artifact，立即在 Google Cloud 撤銷／重設並清理歷史暴露位置。此前端不使用也不需要 client secret。

## 新增教師帳號

1. 管理者在 `production` Environment 的 `PROD_TEACHER_ALLOWLIST` 加入教師完整 email；這是共用部署變更，需重新 build/deploy，不是教師自行設定。
2. 將私人主 Sheet、公開 Sheet（編輯角色）、圖片資料夾與備份資料夾分享給該教師。確認 Drive `capabilities.canEdit`；只有白名單沒有 ACL 仍不得存取。
3. 若 OAuth Audience 為 Testing，在 **Google Auth Platform → Audience → Test users** 加入教師。External Production 或 Internal 則依單位政策管理。
4. 教師用自己的 Google 帳號登入、同意 `openid email drive.file`。第一次由 Google Picker 選取四個已分享資源，使應用取得逐檔授權；不可請教師提供密碼或 token。
5. 教師確認管理頁顯示實際帳號、四項資源皆可編輯，再以測試草稿驗證跨裝置同步與樂觀鎖定。

## 案例藥品圖片與發布操作

1. 先匯入／建立案例與藥品，保持既有 Excel 四表／兩表格式，不在工作簿內嵌圖片。
2. 開啟「案例題庫管理 → 案例藥品照片」，以 medicine ID 選藥；選擇 PNG、JPG/JPEG 或 WebP（原始檔最多 5 MB、最長邊處理至 2048 px）。
3. 核對預覽後按「上傳私人草稿」。替換會建立新 Drive 檔；移除只解除最新草稿關聯。失敗時舊圖與歷史版本不變。
4. 完成案例內容與評量驗證後發布。案例不另設審核狀態；系統只公開該評量引用圖片，匿名讀回圖片與不可變資料都成功後才啟用代碼。
5. 用發布成功畫面的直接連結／QR，在未登入瀏覽器確認學生清單、藥局詳情與 3D 包裝。空圖或失效圖應回退通用標籤，不得阻擋案例。

## 正式部署前與部署後

部署前：確認 PR 的自動程式驗證通過，並完成隔離測試的 Excel 工作簿、兩帳號／兩裝置同步、Picker、圖片 ACL、備份還原、匿名 reader 與 Workspace 公開分享政策驗證；核對 production Environment Variables 指向正式資源且不含任何 `TEST_*` 值。先備份正式公用表，再只新增 `taxonomy_versions`、`taxonomy_terms`、`slot_design_versions` 及其他 schema 所需分頁與第一列表頭，不覆寫既有案例、評量或歷史版本，也不要先寫 `taxonomy / CURRENT` 或 `slot_design` 索引。私人 `review_status` 欄位位置保留但讀取時忽略，新 generation 留空，不需手動刪欄。

新版管理工作台上線前另核對：六頁導覽可見；藥品新增遇到重複 ID 會停止；組卷格位可直接輸入 6 位代碼、新增／移除格位及整組 Excel 覆蓋；發布後同編號目前指標切換，已發布評量歷史快照不變；教師評量頁沒有格位編輯欄，無格位時檢查會失敗並導回「組卷格位」；藥品教案可從共用 medicine ID 加入。部署設定繼續使用既有 production Environment Variables，不把固定資源 ID 硬編碼進 repository，也不建立替代 Sheet。

部署後 smoke test：

1. 匿名開首頁與既有學生案例；Google 後台失敗不得使整站空白。
2. 核准教師登入並確認私人資源 `canEdit`；未核准帳號須被 UI gate 與 ACL 拒絕。
3. 建立無個資的 smoke 草稿、跨裝置讀回、觸發一次版本衝突；完成後依資料治理規則處理測試草稿。
4. 發布獨立 smoke 代碼與一張圖片，匿名讀回、停用、重新啟用並核對歷史版本不變。
5. 在字典管理新增一筆專用 smoke ID，先核對新版本完整筆數，再直接發布；重新整理後建立草稿確認可選，並確認既有評量仍顯示原字典快照。
6. Cloud Console 觀察 Sheets／Drive 錯誤與配額；70 裝置只在事先批准的隔離負載測試執行。

失敗回復：停止 environment approval／停用新代碼；不要刪不可變版本。Pages 程式故障時 revert 造成故障的 commit，讓正常 CI 重新部署前一版；設定錯誤時修正 production variable 後重新建置。資料故障以先前 Drive 備份還原到新測試副本、比對 ID／數量／SHA-256，再經批准切換 ID；不可直接覆寫正式已發布表。圖片發布失敗由程式只回收本次新建且無歷史引用的 permission，人工處理前先查 publication index 引用。

### 本次功能直接部署（略過隔離 Google 測試）

公用表已先備份，並在正式公用試算表新增 `personal_practice_index`、`personal_practice_cases`、`personal_practice_dialogues`、`personal_practice_medicines`、`personal_practice_taxonomy` 五個分頁；既有評量、教材與歷史列未修改。備份副本名稱為 `BACKUP My_Pharmacy_Public_Publication_Template before personal practice schema 2026-12-07`。

1. 在 GitHub repository 的 `production` Environment 確認 `PROD_PUBLIC_SPREADSHEET_ID` 指向本次已更新的公用表：`19N0W8MWUMWaS5MJISqNPOqU4Btqyj-aktUSpvKzPa2k`。若不同，改成該 ID；私人 Sheet ID、圖片資料夾及備份資料夾不需因本次 schema 調整而更換。
2. 推送功能分支並建立 PR，等待 `Verify and deploy to GitHub Pages` 的 `verify` job 成功。這是程式 CI，不需要建立第二份 Google Sheet 或跑隔離 Google 流程測試。
3. 維護者審查並合併 PR 到 `main`。`main` push 會在 CI 通過後執行 `build-production`，讀取 `production` Environment Variables、產生正式設定並部署 Pages；PR 上的 deploy job 會跳過，不要手動對 PR branch 部署。
4. 部署成功後，教師登入正式管理頁，在「案例題庫管理」按「重試同步個人練習題庫」一次，讓目前已存案例立即建立第一版學生題庫；之後每次私人案例儲存會自動同步。若管理頁明確顯示同步錯誤，修正欄位或 Google 權限後再按同一按鈕。
5. 學生端個人練習不需要評量代碼；開始時隨機抽最多 4 題 OTC、2 題 RX，不重複，題庫不足則按可用題數出題。教師評量仍照舊「選案例組卷、檢查、發布評量」，此功能不發布單題、不變更代碼、版本、QR code 或歷史評量。
6. 若已同步的題目含圖片，確認學生端格位以 `medicine_id` 顯示圖片；沒有已公開並驗證的圖片時使用通用外觀。學生端不會取得私人 Drive URL 或管理 Sheet。

## 仍需真實環境驗證

mock 測試無法證明 Workspace 外部分享政策、Picker 對 Shared Drive 的實際行為、`drive.file` 對既有檔案的同意畫面、匿名 `lh3.googleusercontent.com` 圖片讀回、OAuth Audience 狀態、真實 429／5xx 或 70 台裝置配額。這些只能用獨立測試 project／資源完成並記錄證據；正式 migration、ACL、代碼與 Pages 切換仍需另行批准。
