# Phase 1.1 驗收報告

基準為正式 main `2da451d`。保留 Phase 1 的 RX、OTC、全站個人練習與舊藥品教材。

| 檢查 | 結果 |
| --- | --- |
| TypeScript 與 production build | 通過 |
| Vitest | 150 項通過，包含 Excel 產生／重新讀取、版本衝突、錯誤分類、v1/v2 備份、提交相依字典、阻擋已停用引用 |
| 管理端 Chromium | 驗證下載正式與本機 Excel、上傳預覽、手工新增分類、未知分類跨頁保留同一工作簿、另一 browser context 還原、還原失敗保留既有資料 |
| 既有流程 Chromium | 既有四表、增量匯入、評量出包、藥品教材、DEMO31、RX 多藥品、OTC 與離線分享 |
| 維護工具 | 在隔離 checkout 測試字典單獨及與評量合併兩種 ZIP，確認能套用並拒絕再次套用或過時來源 |
| 教材歷史 | 比對上游七個歷史檔 SHA-256，驗證現行評量與分類索引 |
| DEMO32 | 實際技術草稿重查，暫用分類消除 20 項未知 ID，兩題可解性失敗仍阻擋匯入。暫用字典不提交 |
| 手冊 | HTML 和 PDF 的截圖取自 Chromium 實際操作，字典範本經 openpyxl 讀取 |

受管 Chromium 使用專案既有的 `PHARMACY_INLINE_OFFLINE=1` 測試離線分享。桌面 Microsoft Excel 與實體裝置未實測。

```sh
npm run typecheck
npm run build
npm test
PHARMACY_CHROMIUM=/usr/bin/chromium PHARMACY_INLINE_OFFLINE=1 npm run e2e
npm run teaching:test-workbook
npm run check:teaching -- "$(git rev-parse origin/main)"
npm exec tsx -- scripts/validate-teacher-workbook.ts public/simulation "$(git rev-parse origin/main)"
```
