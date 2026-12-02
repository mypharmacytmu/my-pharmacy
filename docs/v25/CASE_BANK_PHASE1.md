# Phase 1 題庫與發布包維護說明

教師從 admin 選 Excel 匯入，確認原子性預覽後以案例題庫管理修訂，最後在評量頁選固定題序與教師藥局。一個代碼一個不可變的教師版本。完整四表格式相容既有轉換流程，增量格式只有第 01 及 02 表。教師可勾選將已知案例 ID 匯入為修訂，同一工作簿內的重複 ID 仍會整批拒絕。

- IndexedDB 資料庫使用 `my-pharmacy-case-bank-v1`，與既有藥品教材草稿隔離。確認匯入、案例儲存及設定後即寫入本機，換裝置使用版本化備份。作業中的表單要按儲存才會納入備份。
- 題目用 `caseId/revisionId` 識別，保存題目、解答、病患對話、分類版、審核／啟用狀態及時間戳。停用影響本機後續選題，已發布快照保持原樣。
- 分類索引位於 `public/simulation/taxonomies/index.json`。新增分類應另加版本檔並由教師核准，現有版本檔不可改寫。初始分類沿用已存在的示例名稱及 ID。新版本固定分類快照，DEMO31 的 taxonomy 不變。代碼比對保留大小寫語意，拒絕大小寫衝突、重複標準化顯示名及非正式分類。
- 學生仍用現有代碼索引載入單一教師版本及對話。題庫、字典管理及製作 Excel 使用的程式由管理端載入。正式管理端不會更新全站個人練習，個人練習需要另外安排發布。

## ZIP 檔案

| 檔案 | 內容 |
| --- | --- |
| `release.json` | schemaVersion、教師版本、檔案清單與 SHA-256 |
| `index-proposal.json` | 單一新代碼及 entry，例如 `{"code":"DEMO32","entry":{"active":true,"manifest":"versions/demo-teacher-v2.json"}}` |
| `public/simulation/versions/<version>.json` | 固定案例、出題順序、教師藥局與分類快照 |
| `public/simulation/dialogue/teacher/<version>.json` | 該版對話及商品名 |
| `public/simulation/case-bank/<version>.json` | 使用的案例修訂資料及評量名稱 |
| `validation.json`、`REVIEW.txt` | 驗證及維護者審閱摘要 |

## 維護者套用流程

在維護專案的功能分支、專案根目錄執行。先使用不寫入的檢查模式，再檢視變更內容並套用。

```sh
npm exec tsx -- scripts/apply-case-bank-release.ts "/path/to/review.zip"
npm exec tsx -- scripts/apply-case-bank-release.ts "/path/to/review.zip" --apply
npm run check:teaching
npm exec tsx -- scripts/validate-teacher-workbook.ts public/simulation
```

套用工具展開受限檔案清單、檢查雜湊、正式分類、案例修訂及可解性，讀取最新索引後只添加新項目。請在 GitHub 的審查頁確認新版本檔、對話、題庫快照及索引差異，確認 Actions 完成後才進行合併。舊 DOM 工作流程、個人練習和藥品教材發布使用各自原有路徑。發現分類缺漏時，維護者先取得教師核准，再行新增字典版本並重測；DEMO32 的技術草稿目前仍須審核。

[教師操作手冊](../../public/CASE_BANK_GUIDE.html) · [DEMO32 驗證報告](DEMO32_VALIDATION.md)

[首次下載、WebGL、題庫記憶體與 30／50／100 工作階段量測](CASE_BANK_PERFORMANCE.md)

[Phase 1.1 分類字典、相依發布與備份格式](TAXONOMY_MANAGEMENT.md)
