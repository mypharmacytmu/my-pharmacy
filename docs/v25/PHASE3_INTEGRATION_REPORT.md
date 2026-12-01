# My Pharmacy v25 Phase 3 整合與驗收

驗收日期為 2026 年 12 月 1 日。正式儲存庫為 mypharmacytmu/my-pharmacy，功能分支為 `feat/v25-production-integration`。

| 來源 | 核對結果 |
| --- | --- |
| 正式 main | `303c6df39aa5d2e07fe646d4d0c60da957836c60` |
| PR #2 head | `f07ddea37a27adecac601daa574fd48119544f5d` |
| DEMO head | `ae5fd872cee02d2cc6ab136ceb1c90e2bef85587` |
| 手冊中應用程式畫面 | `944e73eaecb3abf8fa0a14e512e3deae878fa2f2` |

[搬遷對照表](PHASE3_MIGRATION_MATRIX.md) · [教材基準雜湊](PHASE3_TEACHING_BASELINE.sha256) · [手冊與截圖](../manual/My_Pharmacy_v25_教師操作手冊.md)

## 整合內容

- 學生從首頁進入 C-05，具入口、服務櫃檯、調劑區、八個藥架位置及 RX-03。新局保留兩座初始空架及其餘位置的建架流程。既有架名、格位及藥品識別方式相容。新版成果可渲染原七架資料。
- 正式學生藥品管理、正式 IndexedDB 草稿、藥品教材打包及 v1 進貨沿用原機制。評量用獨立 v2 索引、教師版檔、個人練習資料和分版本對話。教師庫存唯讀，舊代碼版本綁定及已發布版檔由 CI 比對。
- 個人與教師流程移植病患入場、首次確認開始計時、耐心條、OTC 購物籃、RX 藥袋、延後公布成績、解析及 PNG。對話可回看，個人缺貨題保留。計分引擎及 src/simulation/ 與指定 DEMO 逐檔相同。評量及成績卡顯示未經臨床審核警語。
- 四表 Excel、下拉規則、轉換器與工作簿測試已移入。原 15 表工作簿和舊轉換器缺於兩個指定來源，因此無法重跑 15 表轉換。新模板與 DEMO 逐位元相同。

## 本機實證

| 檢查 | 結果 |
| --- | --- |
| npm ci、TypeScript、production build | 通過，Vite 有大型 bundle 提示 |
| Vitest | 11 個檔案，137 項通過 |
| 正式頁面 Chromium E2E | 16 項通過，涵蓋管理端、ZIP、C-05、八架、離線分享、教師固定題序、個人有貨／缺貨、計時、成績與 PNG |
| 固定 C-05 預覽 E2E | 3 項通過，涵蓋桌面、平板模擬及跨場景舊教材 |
| 歷史分享資料 | 以正式 main 與整合版的自包含 viewer 分別插入無 layout 欄位的七架資料，在離線瀏覽器載入。兩版均保留 RX-02 的架名及第 10 格內容 |
| 正式教材歷史 | 4 組現行代碼驗證通過。整合前後 7 個受追蹤歷史教材檔 SHA-256 皆相同 |
| 評量資料與工作簿 | 整合評量 JSON、四表轉換及 3 組工作簿測試通過，含重複 ID、格位、安全映射及版本。另以兩個教師版本驗證可並存，交換既有代碼對應會被拒絕 |
| 兩站路徑與雜湊 | 正式路徑及固定 C-05 預覽隔離驗證通過，21 份正式輸出及 12 份預覽檔雜湊通過 |
| 手冊流程 | 以 production build 自動操作管理、藥品、圖片、主題、匯出、進貨、C-05 上架及教師評量到 PNG。原圖與標註分開保存 |

受管 Chromium 阻擋 file URL，採既有 `PHARMACY_INLINE_OFFLINE=1` 方式驗證完整離線 HTML。實體 iPad／Safari、Windows PowerShell 及 Microsoft Excel 桌面下拉互動待人工驗收。GitHub 上傳步驟適用有分支寫入權限的維護者，手冊截圖為實際未登入畫面。

## Pages 移轉

正式 base 使用 `/my-pharmacy/`，同一份 Vite build 包含學生端與管理端。既有 `/preview/c05/` 與固定 SHA 留在工作流程，可在合併前同時驗收。新增評量索引、工作簿、既有版本的 CI 檢查，延續原教材歷史驗證、預覽隔離與正式檔雜湊。部署限定正式 main 的 push。待維護者驗收新主站後，可在後續 PR 停止固定 SHA 建置，並評估為已分享的預覽連結保留導向。

本次交付不部署正式 Pages。PR #2 保留為設計與預覽來源。
