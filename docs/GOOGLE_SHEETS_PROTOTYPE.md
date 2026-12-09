# My Pharmacy Google Sheets／Drive 原型設定與交接

本文件對應 `src/google/` 的原型。程式仍由 GitHub Pages 部署；教材草稿、發布與停用不再以 GitHub PR 當作資料發布機制。公開內容包含課堂練習答案，並非保密考試系統。

教師管理端的六頁導覽與非工程人員日常流程見 [教師管理工作台與日常操作](TEACHER_ADMIN_WORKBENCH.md)。新版「組卷格位」只拆分介面，資料仍寫入既有 `assessments`、`pharmacies`、`pharmacy_slots`，不建立新的試算表或第二套格位來源。

## 1. 資源與權限邊界

建立四個彼此可辨識的 Google 資源：

1. **私人主資料庫**：Google Sheet，只分享給教師／管理者，絕不可設為知道連結即可讀取。
2. **公開發布資料庫**：另一份 Google Sheet，只含已發布、不可變的學生資料；不得直接公開私人主資料庫、隱藏工作表或草稿分頁。
3. **藥品圖片資料夾**：Google Drive 私人資料夾。上傳草稿時檔案保持私人；發布個別版本時才替被引用檔案加 `anyone/reader`，並讀回確認 MIME type 為圖片後才切換發布索引。
4. **備份資料夾**：Google Drive 私人資料夾。管理頁的 JSON 備份會寫到這裡，`backup_index` 同時記錄 Drive file ID、SHA-256、建立人與時間。

教師白名單只是前端流程防呆，不是伺服器端授權。真正可讀寫權限由 Sheets／Drive ACL 決定；管理頁登入後還會檢查 `capabilities.canEdit`。Google Drive 權限是 ACL，資料夾權限通常向下繼承，因此不要把草稿圖片放進公開父資料夾。參考 [Google Drive 分享與權限](https://developers.google.com/workspace/drive/api/guides/manage-sharing)。

## 2. 建立試算表

私人與公開試算表都先建立空白檔案，依 `src/google/schema.ts` 建立工作表並把 `columns` 依原順序貼到第 1 列。工作表名稱、大小寫、欄位順序和主鍵不得自行改名。

私人工作表包括：`meta`、`medicine_catalog`、`medicine_brands`、`taxonomy_versions`、`taxonomy_terms`、`cases`、`case_revisions`、`case_dialogues`、`pharmacies`、`pharmacy_slots`、`medicine_images`、`teaching_medicines`、`teaching_topics`、`teaching_topic_medicines`、`assessments`、`assessment_versions`、`assessment_cases`、`import_audit`、`publication_audit`、`backup_index`。

公開工作表包括：`publication_index`、`taxonomy_versions`、`taxonomy_terms`、`slot_design_versions`、`assessment_versions`、`assessment_cases`、`assessment_dialogues`、`assessment_medicines`、`assessment_slots`、`assessment_taxonomy`、`teaching_versions`、`teaching_medicines`、`personal_practice_index`、`personal_practice_cases`、`personal_practice_dialogues`、`personal_practice_medicines`、`personal_practice_taxonomy`。

既有公開試算表升級時只新增下列兩個分頁及第一列表頭，不刪除或移動任何舊欄位：

- `taxonomy_versions`：`version_id, base_version, published_at, sha256, indication_count, drug_class_count`
- `taxonomy_terms`：`version_id, kind, term_id, label, status`

新增前先對公開試算表做版本化備份；新增後以管理頁的 schema 檢查讀回表頭。尚未有 `publication_index` 的 `taxonomy / CURRENT` 列時，網站仍讀取 GitHub Pages 既有 taxonomy 檔；第一次直接發布成功後，該索引成為新案例所用正式字典的權威指標。

建議在私人試算表：

- 凍結第 1 列、保護欄位列與 `meta`、稽核分頁。
- 只給實際維護者編輯權，不把保護工作表當成唯一安全機制。
- 不手動排序或刪除 generation 資料；每次保存先寫 staging generation，最後追加 `meta` 啟用列。中斷的 staging 列不會成為目前草稿。
- `publication_index` 是 append-only 狀態歷史；同代碼最後一列是目前啟用狀態，代碼永不重新指派到另一版本。
- 字典直接發布使用固定索引 `content_type=taxonomy`、`code=CURRENT`。每次新增都寫入完整 `taxonomy_versions`／`taxonomy_terms` 新版本並讀回核對，最後才追加 CURRENT 指標；既有評量仍使用自己的 `assessment_taxonomy` 快照。
- 組卷格位直接發布使用 `slot_design_versions` 保存不可變格位版本，並以 `publication_index` 的 `content_type=slot_design`、組卷編號作為目前版本指標。再次發布同編號會更新目前指標；舊格位版本與舊評量快照保留。學生以已發布評量代碼新開場次時套用該編號目前格位。

`slot_design_versions` 表頭依序為：`version_id, code, published_at, sha256, medicines_json, racks_json`。既有公開試算表須在首次使用「組卷格位 → 直接發布」前，先備份後新增這個分頁及表頭；不可自行新增 `slot_design` 索引列。發布功能會先寫入完整版本、讀回驗證，再切換索引。

## 3. Google Cloud 與 OAuth

1. 在專案持有的 Google Cloud project 啟用 Google Sheets API、Google Drive API。
2. 設定 OAuth consent screen；建立 **Web application** OAuth Client ID。
3. Authorized JavaScript origins 加入正式 GitHub Pages origin 與本機開發 origin。OAuth Client ID 可以公開；client secret、service-account JSON、私鑰不得放進前端或 GitHub。
4. 管理頁採 Google Identity Services token model，短效 access token 只保存在頁面記憶體，不存 refresh token。參考 [GIS token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model)。
5. 建立 browser API key，API restrictions 只允許 Google Sheets API 與 Google Picker API，Application restrictions 限制到正式 GitHub Pages HTTP referrer；此 key 只供公開 Sheets reader 與 Picker 載入，不能用來寫私人資料。Drive API 呼叫使用教師短效 OAuth token，不依賴 API key 授權。
6. 複製 `public/my-pharmacy-config.example.json` 為 `public/my-pharmacy-config.json`，填入 OAuth Client ID、受限 API key、兩份試算表 ID、兩個資料夾 ID及教師 email 白名單。實際設定檔已列入 `.gitignore`；部署時應由受控 GitHub Actions Variables 執行 `npm run google:write-config`產生，並確認没有任何 secret。靜態網站中的這些值都可被訪客看見。

### `drive.file`、Google Picker 與測試資源初始化

原型刻意使用非廣泛的 `drive.file`，而不是可讀寫教師整個 Drive 的 `drive` scope。Google 對 `drive.file` 的定義是：應用只能存取由它建立，或使用者透過 Google Picker 選取並分享給應用的特定檔案。單純把手動建立的 Sheet／folder ID 寫進公開設定檔，不等於完成 app authorization。

管理頁現在提供兩條安全路徑，兩者都保留 `drive.file`：

- **Google Picker**：管理者逐一選取兩份試算表與兩個資料夾。設定檔已有 ID 時，Picker 回傳 ID 必須完全相同；Picker 使用 OAuth access token、受限制的 browser key 與 Cloud project number。參考 [Google Picker Web 指南](https://developers.google.com/workspace/drive/picker/guides/web-picker)。
- **應用建立隔離測試資源**：只在 `schemaVersion: 2` 且 `environment: "test"` 開放。應用建立標示 TEST 的容器、兩份試算表及兩個私人資料夾，建立所有 schema 分頁與表頭；公開發布試算表才加 `anyone/reader`，私人主資料庫、圖片與備份維持私人。建立後必須把新 ID 回填測試站 Actions Variables 並重新部署。

Google 官方將 `drive.file` 定義為非敏感、逐檔授權 scope，可存取應用建立或由使用者透過 Picker 分享給應用的檔案。前端目前只要求 `openid`、`email`、`drive.file`；Sheets API 只操作已由 Picker／應用授權的檔案。不要改成可讀寫整個 Drive 的 `drive` 或所有試算表的 `spreadsheets` scope；若未來 Google 政策要求增加 scope，必須先在隔離測試 project 驗證並重新做 OAuth 風險評估。參考 [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)。

`public/my-pharmacy-config.json` schema v2 另需 `environment` 與 `googleProjectNumber`。測試站可先不填四個資源 ID，以進入初始化畫面；production 設定產生器仍要求四個 ID 全部存在。資源 ID、OAuth client ID 與受限 browser key 會公開在靜態網站，不是 secret。

若設定檔缺失或不完整，正式 build 的管理頁會停止，不會假裝已連線，也不會退回公開寫入。開發模式仍顯示清楚的「本機原型模式」警告，僅供既有 IndexedDB 搬移和自動測試。

## 4. 初始資料遷移

依序遷移，不要先刪舊資料：

1. 從目前 `public/teaching/`、`public/simulation/`、case-library、taxonomy 索引讀取所有既有代碼和歷史版本。
   可先執行 `npm run google:migration-seed -- work/google-seed.json` 產生正規化公開列與完整 legacy JSON archive；工具只寫本機輸出，不會呼叫 Google API。
2. 保留原 medicine ID、case ID／revision ID、taxonomy version、教材 code、評量 code、版本及啟用狀態，寫入私人表與公開表的相應正規化列。
3. 在仍有舊草稿的每一個瀏覽器登入新管理頁，按「預覽此瀏覽器的舊 IndexedDB 搬移」。工具讀取 `my-pharmacy-case-bank-v1/drafts/bank` 與 `my-pharmacy-admin-v1/drafts/current`，列出新增、重複和衝突。
4. 衝突（同 ID 不同內容）不得自動覆寫。由教師比較後建立新 revision／version 或明確選擇保留內容。
5. 確認雲端讀回、數量、雜湊與教師抽查都正確後，才由教師自行清理舊 IndexedDB。原型程式不會自動刪除它。

Excel 流程保持不變：完整工作簿仍是 `01_案例編輯`、`02_藥品資料`、`03_教師藥局`、`04_課程設定`；增量仍是前兩表；表頭以 `src/case-bank/workbook.ts` 為唯一準則。管理頁先產生預覽，任何錯誤都不會啟用新的 cloud generation。

### 案例草稿、發布與舊審核欄相容性

- 案例不再有 DEMO／待審核／已核准流程。新案例先存入私人資料庫為 `draft`，通過現有內容、答案、分類、藥品與可解性驗證後即可由管理者明確發布。
- `draft`／`published` 表示私人草稿與不可變公開版本；`active`／`inactive` 表示是否可供新評量及個人練習使用，兩者都不是審核狀態。停用不刪除歷史修訂或已發布評量快照。
- 既有私人 Sheet 的 `case_revisions.review_status` 與舊 Excel「審核狀態」欄保留原欄位位置，以免要求管理者修改現有表格或範本。新版讀取會忽略任何舊值，寫入 Sheet 時留空，不會把 DEMO 自動改成已核准。
- 個人練習池在每次私人案例儲存後自動產生；候選條件為目前修訂 `active` 且 `allow_personal_practice=true`。舊 `stage=draft/published` 不會擋題，也不必人工維護 `eligibleCaseIds` 或先組卷發布評量。
- 個人練習同步只輸出學生判題所需的案例答案、解析、對話、必要藥品與分類資料，不複製私人管理 Sheet。新資料先寫入公開表、讀回比對，再追加 `personal_practice_index` 作為啟用指標；失敗時學生仍讀上一個有效版本，管理頁可按「重試同步個人練習題庫」。
- 每場個人練習隨機抽最多 4 題 OTC、2 題 RX，同場不重複；題庫不足時使用實際可提供題數。停用或取消個人練習勾選的案例不會進入新版本，歷史評量快照不受影響。舊 `personal.json`／`approvedCaseIds` 僅在沒有雲端練習池時作相容讀取。

### 案例藥品圖片生命週期

1. 在「案例題庫管理 → 案例藥品照片」依穩定 medicine ID 選擇 PNG、JPG/JPEG 或 WebP。原始檔不得超過 5 MB；管理頁會解碼、縮放至最長邊 2048 px 以內並轉成 WebP 後才顯示待上傳預覽。
2. 按「上傳私人草稿」才會新增 Drive 檔案及 `medicine_images` 列。選檔或上傳失敗不會清除舊圖片；替換一律建立新檔，不覆寫歷史檔。
3. 移除只追加 `removed` 關聯，不刪 Drive 舊檔，也不撤銷歷史發布所需權限。Excel 格式不增加圖片欄位；匯入後再依 medicine ID 補圖。
4. 發布評量時，只處理該版本藥局引用且仍有草稿圖片的 medicine ID。系統加 `anyone/reader`、匿名讀回確認為圖片、寫入不可變 `assessment_medicines.image_url` 並完成九表讀回後，才啟用代碼索引。
5. 圖片權限或版本讀回失敗不會啟用代碼。回滾只撤銷本次新建且未被任何 publication index 歷史版本引用的權限；既有公開權限不會誤刪。
6. 學生只讀公開版本 URL，不帶教師 OAuth token。網址空白或圖片失效時，清單隱藏縮圖，3D 包裝保留通用文字／色彩標籤，案例仍可作答。

圖片同步按鈕會掃描設定的 Drive 圖片資料夾，以 `case-{medicine_id}-{UUID}[.副檔名]` 對照目前有效的 `medicine_catalog.medicine_id`。同一藥品取最新 Drive `modifiedTime` 的有效 PNG、JPEG 或 WebP；不支援、檔名不合、找不到 ID、尺寸或大小不合的檔案會列出原因，不建立關聯。同步只追加 `medicine_images` 關聯，舊 Drive 檔與已發布評量圖片保留。格位仍只保存 `medicine_id`；發布評量與個人練習讀取藥品圖片時，均按 ID 取圖，不將圖片複製到格位列。

## 5. 發布與學生讀取

評量或教案發布順序：

1. 使用既有驗證器檢查代碼、案例修訂、啟用狀態、藥品參照、OTC／RX 可解性、C-05 格位和字典版本。
2. 把版本列追加到公開試算表；這些列不可覆寫。
3. 以公開 reader 读回版本，确认完整。
4. 最後才追加 `publication_index` 啟用列；失敗時舊版仍有效，孤立 staging 版本不可由代碼載入。
5. 顯示代碼、版本、時間和 `?assessment=CODE` 或 `?teaching=CODE` 直接連結與 QR code。學生開啟後自動帶入代碼。原型 QR 圖由 `api.qrserver.com` 依公開連結產生，不會傳送 OAuth token、教師 email 或私人試算表 ID；若學校政策不允許第三方 QR 服務，上線前應改成本地 QR 套件。

學生 reader 對九個公開工作表使用一次 `spreadsheets.values.batchGet`，在目前頁面記憶體快取整個結果，不逐題重抓。HTTP 429／5xx 使用具 jitter 的有限指數退避。Google 目前列出每 project 每分鐘 300 次讀取、每 user/project 每分鐘 60 次，batch request 計為一次；約 70 位學生各一次 batchGet 是 70 次 project read，低於 300 次，但仍須在正式活動前用實際 Cloud project 監看配額。Google 也建議 payload 約控制在 2 MB 並使用 exponential backoff。參考 [Sheets API limits](https://developers.google.com/workspace/sheets/api/limits)。

學生的姓名、作答、分數和遊戲進度只存在目前頁面記憶體，不寫入 Sheets 或 Drive。公開答案可被檢視，產品文案應維持「課堂練習」。

## 6. 備份、還原與交接

- 每次大型匯入或發布前呼叫 Drive JSON 備份；手動備份也寫入同一私人資料夾。不要只把下載檔留在某位教師的電腦。
- 還原時先讀 JSON、驗證 schema、建立預覽、檢查 ID／版本衝突，再以新 generation 寫入；不得就地覆寫已發布版本。
- 每學期至少演練一次：由第二位管理者登入、讀取草稿、建立測試備份、還原到測試副本並驗證公開 reader。

### 有 Workspace／Shared Drive

- 資源放在 Shared Drive；至少兩位管理者具 `organizer` 或足以管理內容的角色。
- OAuth app 若由學校管理，可依資訊安全流程設為 internal／trusted；不要啟用 domain-wide delegation 給此純前端原型。
- 專案群組可取代逐一分享，但教師白名單仍要同步維護。

### 沒有 Workspace／Shared Drive

- 使用專案專用 Google 帳號擁有 Cloud project、兩份試算表及兩個 Drive 資料夾；不要使用即將離職者個人帳號。
- 將至少兩位可信任管理者設為試算表 editor、資料夾 editor，並把復原 email／2FA／離職交接納入單位制度。
- My Drive 檔案不能在個人帳號間直接轉移所有權時，應由新專案帳號建立資源、匯入已驗證備份，切換設定檔 ID，先在測試 URL 驗證，再撤銷舊帳號權限。

## 7. 尚需真實 Google 環境驗證

原型測試使用 mock，不會建立或修改正式 Google 資源。上線前需由專案管理者驗證 OAuth consent、Drive `drive.file` 對既有資源的可見範圍、組織外公開圖片政策、Shared Drive 行為、API key referrer restriction、70 台學生裝置同時讀取、429 實際錯誤訊息，以及備份還原演練。

正式 GitHub Environment、教師新增、部署、smoke test 與回復步驟見 [正式部署與交接清單](GOOGLE_PRODUCTION_DEPLOYMENT_CHECKLIST.md)。
