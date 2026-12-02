# Phase 1.1 分類字典版本與編輯備份

## 教師操作

從 `/admin/#dictionary` 進入分類字典管理。顯示的是兩份狀態分離的資料。網站正式版來自公開索引，本機版來自題庫的 IndexedDB。新增、改名、停用或套用 Excel 後會寫入本機草稿。發現案例 Excel 有未知 ID，可從驗證結果開啟字典管理，再返回重新檢查同一份檔案。

字典 Excel 的前兩張為「01_適應症」「02_藥理分類」，各含「ID」「中文名稱」「狀態」。保留「03_版本說明」的原始正式版本。以空白模式下載時可只填增量。預覽合併增量，沒有列出的舊項目會保留。上傳基於歷史版本的檔案會列出與現行版的差異，須使用最新來源重新整理。網頁可查某分類被哪些本機草稿案例與藥品引用。

教師完成分類審查後用「檢查並建立新版本」→「確認教師核准」。此版本仍為本機待發布。只有網站的公開索引指向新版本且網站完成部署後，管理端才會列為正式。已有案例綁定的本機字典內容會固定，可核准、下載及出包。若當時網站更新了正式來源，須先對照歷史草稿與新版，再決定要發布哪份內容。可備份並捨棄未被案例引用的過時草稿。

[教師 HTML 手冊](../../public/CASE_BANK_GUIDE.html) · [PDF](../../public/CASE_BANK_GUIDE.pdf) · [空白 Excel（以 v1 為來源）](../../public/templates/分類字典空白模板.xlsx)

## 字典與評量快照

- 版本檔位於 `public/simulation/taxonomies/<version>.json`。沿用 `schemaVersion: 1`、`version`、`indications`、`drugClasses`，項目欄位為 `id`、`label`、`status`。
- 公開 `index.json` 保有全部歷史版本。新稿使用 UUID 產生的新版本 ID，索引只新增版本並將 `current` 指向新檔。CI 保護舊檔及版本歷史。公開版本中的 ID 保留原字元與大小寫，變更顯示名稱或狀態須另建版本。
- 新匯入校驗僅接受 active 分類。評量選題固定於一個字典版本，案例與可選庫存不可使用該版已停用的分類。舊評量保有其原先分類快照及計分規則。
- 在瀏覽器的新評量若依賴本機字典，必須完成教師核准。ZIP 會多帶 `taxonomy-proposal.json` 與新版本 JSON，現有 `release.json` 記錄兩份檔案的 SHA-256。字典可獨立出包，或和其相依的新評量合併送審。已登錄的同內容字典可直接被新評量引用。
- 維護者使用 Phase 1 的同一個 `scripts/apply-case-bank-release.ts`。它檢查當前來源、舊版本是否保留、雜湊、核准記錄、字典與評量快照及可用庫存。預設僅在暫存區驗證。帶 `--apply` 會寫入新檔和合併索引。請從最新 main 的功能分支執行並送 PR。任何字典包的過時來源都會阻擋套用。

## 備份版本

新備份是以下 JSON 容器。

```json
{
  "schemaVersion": 2,
  "createdAt": "2026-12-02T00:00:00.000Z",
  "baseDictionaryVersion": "case-bank-taxonomy-v1",
  "bank": {
    "schemaVersion": 1,
    "updatedAt": "2026-12-02T00:00:00.000Z",
    "revisions": [],
    "medicines": [],
    "brands": {},
    "assessments": [],
    "inactiveKeys": []
  }
}
```

如果有本機字典修改，`bank.dictionaryDraft` 另含 `baseVersion`、`dictionary`，以及經教師確認後的 `approvedAt`。已發布歷史字典以版本參照保留。舊版未包裝的 `schemaVersion: 1` 仍可讀，IndexedDB 名稱與結構保持相容。預覽會顯示建立時間、原始版本、案例／藥品／評量／字典變更數，以及和本機草稿的重疊與取代範圍。確認時使用同一筆 IndexedDB 交易整批替換，遇無效備份、缺失參照或另一分頁已存檔時保留現有資料。

## DEMO32 技術驗收

用 Phase 1 提供的 DEMO32 技術草稿重查。現行正式字典有 20 項未知 ID。僅在本機驗收加入七個暫用分類 ID，所有未知分類錯誤消失，七題仍不予匯入，因為教師藥局對 `OTC_DEMO_02` 與 `OTC_DEMO_03` 沒有完整可選作答組合。授課教師須核對第 4、6 列的過敏分類、適應症及可選藥品，並完成原報告的臨床審核。這次驗收未把暫用分類、DEMO32 或安全語意寫入正式字典或發布包。
