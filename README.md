# My Pharmacy v25
Interactive 3D pharmacy education game.

短暫體驗的繁體中文 3D 藥學教育遊戲。遊戲只在記憶體保存個人進度。Google Sheets／Drive 教材資料庫原型將團隊草稿移到私人 Google 資源，學生只讀另一份公開發布試算表；未設定 Google 的開發模式仍保留舊 IndexedDB，僅供遷移與相容測試。

學生上架一次即可自動填滿同品項的橫列及縱深。新版使用固定 1.5 倍包裝、彩色通用標籤、全正面及曲面貼圖，獨立藥架支援縮放及平移。

進入「我的藥局」並按「開始營業」後，可選擇原有的隨機個人練習，或輸入教師提供的已發布考卷代碼。固定考卷沿用該發布版本的固定題序或題庫抽題設定，但藥架、格位、圖片與庫存一律使用學生目前的個人藥局；缺藥時依個人練習既有的供應不足流程作答，不會自動補貨。

## 本機使用

需要 Node.js 24、npm 及支援 WebGL 的瀏覽器。學生可在 C-05 練習上架與個人營業，也可載入唯讀的教師指定藥局。

```sh
npm ci
npm run dev
```

使用終端機顯示的埠。Vite 預設埠 5173，遊戲路徑為 `/my-pharmacy/`，管理端為 `/my-pharmacy/admin/`，新手手冊為 `/my-pharmacy/ADMIN_GUIDE.html`。亦可直接開啟 [新手手冊](public/ADMIN_GUIDE.html)。

新版教師管理端分為「總覽、藥品與字典、案例題庫、組卷格位、教師評量、藥品教案」六頁；非工程人員操作順序、Google Sheets 相容性與發布邊界見 [教師管理工作台說明](docs/TEACHER_ADMIN_WORKBENCH.md)。

## 檢查與部署

```sh
npm test
npm run check:teaching
npm run build
npx playwright install chromium
npm run e2e
```

CI 在 Pull Request 與 main 上驗證教材歷史、測試與建置。GitHub 的 Settings → Pages → Build and deployment → Source 選 GitHub Actions。合併後由 workflow 部署 `dist/`。部署目標為 `https://mypharmacytmu.github.io/my-pharmacy/`，實際可用性以 GitHub 部署紀錄及遠端驗證為準。

## 教師操作與評量教材

題庫管理從 admin 入口開始。教師可預覽 Excel、建立案例修訂、固定題序或題庫抽題；Google 設定完成後由管理頁直接發布。Phase 1 文件保留舊 ZIP 流程作為歷史與相容參考。

- [Phase 1 教師手冊（HTML）](public/CASE_BANK_GUIDE.html)
- [Phase 1 教師手冊（PDF）](public/CASE_BANK_GUIDE.pdf)
- [維護者發布流程](docs/v25/CASE_BANK_PHASE1.md)
- [DEMO32 逐列報告與待審核項目](docs/v25/DEMO32_VALIDATION.md)

- [教師操作手冊（Word）](docs/manual/My_Pharmacy_v25_教師操作手冊.docx)
- [教師操作手冊（PDF）](docs/manual/My_Pharmacy_v25_教師操作手冊.pdf)
- [四表 Excel 範本](docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx)
- [Phase 3 驗收報告](docs/v25/PHASE3_INTEGRATION_REPORT.md)

教師指定藥局與案例使用獨立的 `public/simulation/`。測試教師代碼 `DEMO31` 用於載入測試評量，藥品主題仍依下節流程發布。評量範例與安全資料尚未經教師臨床審核。

```sh
python3 -m pip install openpyxl==3.1.5
npm run teaching:convert -- docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx --output /tmp/my-pharmacy-teacher-preview
npm run teaching:test-workbook
npm exec tsx -- scripts/validate-teacher-workbook.ts public/simulation
```

## 教材發布

Google Sheets／Drive 原型的設定、遷移、備份、配額與交接請見 [Google Sheets／Drive 原型手冊](docs/GOOGLE_SHEETS_PROTOTYPE.md)。完成設定後，管理頁會直接發布不可變版本到公開試算表，不再要求教材 PR；下列 ZIP 流程只保留為未設定 Google 的本機相容測試與歷史說明。

隔離測試站使用 [Google 測試部署與驗收清單](docs/GOOGLE_TEST_DEPLOYMENT_CHECKLIST.md) 與手動 workflow `Build and deploy isolated Google test site`。測試站保留 `drive.file`，可透過 Google Picker 授權既有測試資源，或在明確的 `environment: test` 設定下由應用建立 TEST 資源；workflow 只部署到另一個測試 repository，不會更新正式 Pages。

正式 Google 教材管理上線前，依 [正式部署與交接清單](docs/GOOGLE_PRODUCTION_DEPLOYMENT_CHECKLIST.md) 建立受保護的 `production` GitHub Environment、完成雙管理者交接並先通過隔離測試；案例藥品照片的生命週期與權限規則記載於 [Google Sheets／Drive 原型文件](docs/GOOGLE_SHEETS_PROTOTYPE.md#案例藥品圖片生命週期)。

1. 在管理端驗證並匯出 ZIP 後，先解壓縮。確認有 `public/teaching/index.json`、新的 `versions/*.json`，有圖片時另有 `images/*`。
2. 將檔案合併到從最新 `main` 建立的 Git 分支，維持這些相對路徑。新版本與圖片放進各自資料夾；比對索引，確認保留原有代碼和版本對應。若匯出後 `main` 又收錄其他教材，取得最新索引並重新匯出，或合併索引時只增加本次代碼。
3. 以 GitHub Pull Request 檢查差異及驗證結果。合併後等 Pages 的部署工作成功。
4. 開啟學生遊戲的「我要管理藥品 → 從已知的代碼進貨」，輸入該六位代碼，點「預覽進貨」核對後再確認。ZIP 供維護者發布，學生只需輸入代碼。

已發布的版本、圖片及代碼對應維持不可變；停用或重新啟用只提交索引狀態。教材與代碼均屬公開資料。

- [v24 第一階段 UI／UX](docs/REQUIREMENTS_V24.md)
- [v23 正式需求](docs/REQUIREMENTS_V23.md)
- [v22 正式需求](docs/REQUIREMENTS_V22.md)
- [v22 補充指令](docs/REQUIREMENTS_V22_SUPPLEMENT.md)
- [架構與場景參數](docs/ARCHITECTURE.md)
- [實作決策與陳列數量](docs/DECISIONS.md)
- [測試結果](docs/TEST_REPORT.md)

## OTC 2026 教材與案例草稿

2026 教材的來源、TFDA 核對表、七組進貨代碼與正式 Google Sheets 匯入流程請見 [整合與發布注意事項](docs/teaching-2026/TMU-v25-integration.md)。疾病主題案例庫為教師審查草稿，不直接發布為學生評量。
