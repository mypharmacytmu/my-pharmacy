# Phase 2 題庫與評量發布

教師使用 [HTML 操作手冊](../../public/CASE_BANK_GUIDE.html)、[PDF](../../public/CASE_BANK_GUIDE.pdf)、[兩表案例 Excel](../../public/templates/新增案例模板.xlsx) 和 [格位 Excel](../../public/templates/藥局格位模板.xlsx)。

## 資料與遷移

瀏覽器沿用 IndexedDB `my-pharmacy-case-bank-v1`。新增 `caseBankPhase`、以案例 ID 為鍵的 `caseStatus`、已匯出修訂記錄，以及評量的 `selectedCaseIds` 與驗證和匯出指紋。舊修訂引用保留於原欄位，遷移會依原題序找出對應案例 ID。未解析和重複的引用留待教師修復。更新會繼續使用既有交易與更新時間檢查。

案例清單依案例 ID 顯示最新版。內容比對涵蓋題目、答案、對話、審核及字典版本。可更新尚未匯出的本機草稿。歷史版本與已匯出版本保留原內容，後續修改建立獨立修訂。評量草稿每次檢查解析選定案例的最新版，已發布代碼使用其不可變快照。

## 維護者套用

1. 同步正式 main 並建立發布分支，使用教師提供的 ZIP 預先驗證。
2. 案例題庫 ZIP 執行 `npm exec tsx -- scripts/apply-case-library-release.ts ZIP`，通過後加 `--apply`。評量或字典 ZIP 使用原有 `scripts/apply-case-bank-release.ts`。
3. 審查工作樹差異、執行歷史檢查、提交新分支並送 PR。GitHub Actions 使用相同的驗證入口。網站發布權限沿用 GitHub 權限。

獨立題庫 ZIP 內的 `release.json` 記錄 SHA-256。 `library-proposal.json` 記錄基準索引雜湊、要新增的案例修訂及啟停變更。可攜帶不可變藥品目錄及已核准字典依賴。 `validation.json` 記錄驗證摘要。正式題庫使用 `public/simulation/case-library/index.json`，每筆記載目前版、歷史版、狀態、字典版本、時間及雜湊。套用時先檢查基準與內容，再於暫存目錄執行正式驗證。過時或已套用的提案會被拒絕。

評量 ZIP 沿用 `index-proposal.json` 與固定快照，包含教師代碼索引提案、案例與題序、藥品、格位、分類快照、對話和修訂參照。RX 及 OTC 可解性繼續使用正式評分引擎。案例更新或配置修改後需重新驗證。

## 本機效能量測

使用 Chromium 與本機建置站，測量 IndexedDB 合成草稿、進入題庫至列表顯示、搜尋至結果顯示，以及 GC 後 JavaScript heap。學生入口依舊在輸入代碼後載入個別教師評量。管理端每頁顯示 30 筆，讀取正式目前版本採分批，選擇歷史時才抓取對應的舊修訂。

| 合成案例 | JSON 大小 | 載入 | 搜尋 | JS heap |
| --- | ---: | ---: | ---: | ---: |
| 100 | 69,071 bytes | 1,037 ms | 78 ms | 4.32 MB |
| 500 | 346,671 bytes | 883 ms | 45 ms | 4.63 MB |
| 1,000 | 693,671 bytes | 971 ms | 61 ms | 4.94 MB |

這組數字來自本機合成資料。正式大量案例的網路延遲及真實學生並行量未實測。

## 驗證項目

- 型別檢查、正式建置、Vitest、Playwright Chromium、Python Excel 轉換器，以及 Git 歷史對照。
- 瀏覽器驗證兩表新增及更新、重複匯入略過、單一案例網頁編輯、重新驗證、題序及不同格位配置、RX 缺藥、OTC 過敏阻擋、獨立案例發布、評量出包與另一瀏覽器讀取。
- 使用下載的發布包在隔離工作樹驗證與套用。另測試核准的字典可隨案例新增，未核准的字典會阻擋出包，重複套用會拒絕。
