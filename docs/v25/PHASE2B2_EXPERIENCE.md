# Phase 2B-2 驗收與教師工作簿使用說明

本次以獨立 DEMO 的 `1351516aba8034929569affce10d66db11945d0f` 為基準。基準的 Pages verify、deploy、verify-live 均成功。本功能分支留待審核，公開站仍使用原版。適應症、用藥條件、題目正文、教師上架與評分公式沿用既有資料。

## 營業體驗

- 病患沿 C-05 南門中央的 x = 5.50 m 從 z = 8.38 m 步行至 z = 4.55 m，面向櫃檯。以 0.30 m 半徑驗證入口及走道與藥架、櫃檯、調劑桌、等候區的淨空。啟用減少動態效果時直接顯示於櫃前。
- 頭上「！」及場景外的「與病患對話」按鈕皆可開始交流。首次確認才開放作答與計時。取消首次對話仍在等候，重看對話不改變起點或草稿。無法顯示 WebGL 時仍可閱讀需求及操作可用的文字流程，3D 選藥仍需要 WebGL。
- OTC 面板顯示正式需求與購物籃。RX 面板以處方箋顯示原 prompt 與藥袋。原有目錄高亮、3D 選藥確認、取消、去重、類別上限、RX 替換與移除保留。
- 耐心條按原目標秒數變色。超時仍可作答，提交時凍結時間與原計分引擎結果。每題只顯示服務完成訊息，全部完成後才展示成績。收尾 Modal 可查看詳細解析，或下載含姓名、分數、題數、完成日期與警語的單張 PNG。
- 純粹缺藥的個人案例依原定順序保留。必要映射不足會指出涉及案例與藥品。教師模式仍由原驗證器要求完整可行解。
- 現行兩題沒有經教師提供的對話欄位，`dialogue.json` 的對話清單留空。介面使用中性問候作為備援，原 prompt 在確認後依原文顯示。此備援為介面文案，臨床資料仍為 `DEMO_NOT_APPROVED`。

## 四張表

| 工作表 | 使用方式 |
| --- | --- |
| 01_案例編輯 | 新增唯一案例 ID，填寫題型、題目或處方、教師解析、正數目標秒數、標題、個人開放與審核狀態。OTC 填需求、懷孕狀態及種類上限，可另填過敏分類。RX 填一項藥品參照。病患稱呼與對話一起填，或兩欄均留空。 |
| 02_藥品資料 | 新增唯一藥品 ID、學名、劑量及劑型。藥理分類、需求標籤與懷孕安全碼採用既有詞彙，並人工核對。商品名與教師備註可省略。 |
| 03_教師藥局 | 選擇 C-05 藥架、格位、藥品及可選性。Excel 格位從 1 起算，每格限一筆。教師版本必須符合第 04 表。 |
| 04_課程設定 | 填寫來源與個人／教師版本、題數、教師測試代碼，並用兩個順序欄分別控制題目與順序。留空即略過該模式。個人模式題數須與納入的 OTC／RX 個數一致。字典 ID 與標籤對照也放在此表。 |

多標籤用半形分號分隔。ID 不含分號，無需跳脫。藥品完全沒有適應症映射只在已人工確認時填「無」。待審核的案例請保留於工作簿並留空兩個納入順序。字典外的詞彙需先交教師審查，並納入版本化 taxonomy 資料。安全碼與每列審核狀態均須人工確認，轉換器只接受整份教材仍為 `DEMO_NOT_APPROVED` 的 DEMO。

教師藥局有解的工程檢查使用既有發布契約。契約中的 `approvedCaseIds` 表示允許進入本次 DEMO 規劃的案例集合，各列實際審核狀態和整份教材的未審核標記另保存在轉換報告。公開部署前需由教師複核安全映射、兩題解析及選藥條件。

## 轉換與檢查

在 Node 24 的專案根目錄執行 `npm ci`。Python 需安裝 `openpyxl==3.1.5`。

```bash
npm run teaching:convert -- docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx --output /tmp/my-pharmacy-teacher-preview
npm run teaching:test-workbook
npm exec tsx -- scripts/validate-teacher-workbook.ts public/simulation
```

輸出目錄必須是新的，且位於正式教材及 `public/` 之外。根目錄內的 `conversion-report.json` 保存 Excel 雜湊、轉換器與教材版本、時間、審核及題目納入／排除原因。其餘由 `simulation/` 提供既有索引、教師版本、個人設定與獨立的 `dialogue.json`。病患對話及教師商品名只供畫面展示。相同工作簿重跑會得到內容一致的四份應用資料，報告時間依執行更新。

錯誤訊息會標示表名、列、欄位和修正方式。例如「03_教師藥局 第 4 列『格位』：OTC-01 第 2 格重複上架。建議：每格只保留一筆。」

原 15 張表的 Excel (3) 仍可使用原專案的 `scripts/convert-phase2b-demo.py`、`scripts/validate-phase2b-demo.ts`，先在 `/tmp` 轉換與驗證。此次實跑的輸出與既有三份 DEMO JSON 逐位元組一致，原始工作簿 SHA-256 前後相同。

## 驗收指令與範圍

```bash
npm run typecheck
npm test
npm run build
PHARMACY_CHROMIUM=/usr/bin/chromium npm run e2e
npm run check:teaching -- 1351516aba8034929569affce10d66db11945d0f
```

工程驗收涵蓋 Chromium 桌面、平板尺寸觸控模擬、減少動態效果、模擬停用 WebGL、個人與教師兩題、原成績及 PNG。單元測試涵蓋中央走道幾何、資料缺漏與部分庫存、版本化對話契約。工作簿以 openpyxl 開啟並驗證四張工作表、下拉及錯誤規則。實體 iPad／Safari、Microsoft Excel 桌面版的下拉互動及公開站驗收仍待進行。

### 驗收結果

| 項目 | 結果 |
| --- | --- |
| 型別檢查與 production build | 通過 |
| Vitest | 137 項通過，含既有 134 項與 3 項新增測試 |
| Chromium E2E | 6 項通過，涵蓋兩種模式、3D 入場、首次與重看對話、上限與替換、超時與分數、凍結計時、PNG 及 WebGL 替代流程 |
| 四表工作簿 | 3 組測試通過，含九種錯誤輸入、上架重複、對話及商品名獨立存放、重跑等價 |
| JSON 與舊版教材 | 新舊轉換及現行 DEMO JSON 驗證通過。4 組 v1 歷史教材驗證通過。 |

### 變更檔案

- `src/scene.tsx`、`src/operation/patient.tsx`、`src/operation/dialogue.ts`
- `src/operation/operation.tsx`、`src/operation/data.ts`、`src/operation/entry.tsx`、`src/pharmacy.tsx`
- `src/operation/report.tsx`、`src/operation/style.css`、`src/style.css`
- `public/simulation/dialogue.json`
- `package.json`、`scripts/teacher-workbook.py`、`scripts/validate-teacher-workbook.ts`
- `tests/phase2b-demo.e2e.ts`、`tests/patient.test.ts`、`tests/teacher-workbook-check.py`
- `docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx`、本報告
