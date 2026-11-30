# Phase 2A 工作包 E 工程 Beta 驗收

基準為工作包 D 提交 `ce7f3e8f1b0b680ab5ae31ff7a745c3564d27915`，審查分支 `test/v25-phase2a-beta`。本文件記錄實際驗收，正式預期保留在[原測試矩陣](PHASE2A_TEST_MATRIX.md)。

## 驗收結論

| 層級 | 結論 | 依據 |
|---|---|---|
| A 工程回歸 | Pass，限合成資料與雲端 Chromium 測試範圍 | A/B/C/D 邏輯、個人／教師瀏覽器流程、既有場景、PNG 與網路請求稽核 |
| B 正式教學資料 | Blocked by Teaching Data | 尚無已核准首批案例、映射或正式 v2 題包。[資料準備清單](PHASE2A_BETA_TEACHING_READINESS.md) |
| C 實體裝置及使用者 | Pending Device Validation | 未在實體 iPad／Safari 驗證觸控、休眠、畫面版型、下載流程及真實使用者操作 |
| 正式部署前置 | 尚未達成 | 仍須完成 B、C 與使用者最終核准。本分支未合併、發布或部署 |

## 環境與重現

Debian GNU/Linux 13 (trixie)，Node.js 24.22.3、npm 11.19.1，Chromium 156.0.8078.79，SwiftShader WebGL 與 Playwright。平板證據來自 Chromium 觸控模擬。新題、姓名與藥品使用虛構 fixture。歷史相容測試使用原有公開 v1 檔。

| 代號 | 指令 | 結果 |
|---|---|---|
| 安裝 | `npm ci --cache .npm` | 通過，依 lockfile 安裝 121 套件 |
| 型別 | `npm run typecheck` | 通過 |
| U | `npm test` | 最終版 134 Pass、0 Fail、0 Skipped |
| 建置 | `npm run build` | 通過，Vite 提示既有大型 bundle |
| H | `npm run check:teaching -- 303c6df39aa5d2e07fe646d4d0c60da957836c60` | 通過，核對四組發布代碼與歷史資源 |
| E | `XDG_CACHE_HOME="$PWD/.cache" PHARMACY_CHROMIUM=/usr/bin/chromium PHARMACY_INLINE_OFFLINE=1 npm run e2e` | 最終版 28 Pass、0 Fail、0 Skipped |

重跑紀錄：D 基準單元 133／133、E2E 24／24。E 新增 1 項單元及 4 項 E2E。新 E2E 首跑 3 通過、1 失敗，修正後新 E2E 重跑 4／4，最終全套再確認 28／28。重跑未觀察到同條件下不穩定的通過或失敗，旋轉後畫面仍有取樣角度差異。

## 缺陷與修正

**E-01，T26／T40 的結果頁姓名溢位。** 以 768 px 視窗輸入含長不斷行英文字串的中英文合成姓名，完成教師 fixed 兩題並查看整場結果。修正前頁面寬度達 5,419 px，同一輪的 PNG 內容、順序及非空白斷言已通過。原因是結果摘要採用 CSS Grid，長姓名摘要沿用最小內容寬度，沒有結果檢討區的任意換行規則。

修正 `src/operation/style.css`，將 `overflow-wrap: anywhere` 套用至摘要。重跑同一案例後視窗不再水平溢出，逐頁 PNG 編號、檔名、影像像素與畫面文字核對仍通過。修正與回歸測試提交為 [b3b5599](https://github.com/mypharmacytmu/my-pharmacy/commit/b3b559966e61f6bdc74773196ba710b5fce5aa48)。

## 專項證據與限制

- **兩模式**：原有個人 3D 選藥／提交／PNG 流程通過。加測有目錄但未上架、空格、退出編輯上架再開場及冗餘扣分。教師瀏覽器拒絕錯誤／未知／停用代碼、v1/v2 衝突、版本錯誤、無解、安全資料不足及 pool。fixed 兩名學生同序、草稿隔離。跨測試驗證 OTC 與 RX 均有正誤結果。
- **時計與分數**：同案例、庫存、答案及六個時間值比對 `scoreAnswer()`、兩個場次、逐題檢討與摘要。測試含 59.9、60、60.17、69、120、150 秒，並確認重複提交不重計。Chromium 測分頁凍結、模擬睡眠跳時、提交後時間固定及轉場重設；單元測回撥與高水位。真實 Safari 睡眠為 Pending Device Validation。
- **PNG 與隱私**：以瀏覽器攔截 Canvas 繪字，拼回所有分頁內容逐字比對 DOM。每張 PNG 可解碼、非空白、頁碼與檔名一致。長中文解析及姓名保留尾端，未發現請求寫入、body 或 URL 夾帶合成私密姓名。重整後作答狀態清除。以長報表專項重跑保留兩頁測試 PNG，人工開啟末頁確認中文字形、解析尾端與「第 2／2 頁」可讀。重現時可在 Playwright 輸出目錄尋找 `long-report-1.png`、`long-report-2.png`，影像未提交至 Git。
- **3D**：七架與 C-05 八架、RX-03、旋轉、縮放、入口／預設相機、返回總覽、桌面與平板觸控模擬均有測試。RX-03 近景十個物理格位逐格點選；另驗空格、不可選格與提交後停用。場景、布局與相機程式維持 D 基準。
- **視覺**：以 Sharp 解碼 RGB 比對 `docs/v25/screenshots/c05/` 與 `test-results/c05-*/` 同名影像。桌面、平板、入口、OTC-01、OTC-03、OTC-05 共六張逐像素相同。手動旋轉後的櫃檯畫面同尺寸，501,828 像素中 30,645 不同，7,773 像素至少一個通道差逾 24，平均通道差 1.324／255。人工對照確認相機取樣位置微移，未見設備、布局、陰影或標示缺件。本項保留差異，未更換基準圖。
- **離線 HTML**：直接使用本環境 Chromium 開啟生成的 `file://` 匯出檔，回覆 `net::ERR_BLOCKED_BY_ADMINISTRATOR`。E2E 改以同一份匯出內容在隔離瀏覽器內載入，涵蓋無場景標記及 C-05。原生檔案導覽仍未驗。

## T01–T42 逐項紀錄

U、E、H 為上述執行指令。Pass 只表示本列指定的工程測試層級，正式教材及實機見各自驗收。Partial 對應本列明確未涵蓋範圍。

| ID | D／R | 測試種類 | 指令 | Fixture／操作 | 原預期 | 實際結果 | 狀態 | 證據 | 尚待條件 |
|---|---|---|---|---|---|---|---|---|---|
| T01 | D01/R02 | 單元 | U | OTC 選 X、Y | 覆蓋 A、B，準確率 100% | X、Y 完整涵蓋且準確率 100% | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T02 | D01/R02 | 單元 | U | 只選 X | 缺 B，準確率 50% | 只覆蓋 A，準確率 50% | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T03 | D01/R04 | 單元 | U/E | X、Y、Z，未超限 | Z 冗餘，準確率 90% | 額外一項扣 10 點。瀏覽器第二場出現 90% 與冗餘品項 1 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T04 | D01/R04 | 單元 | U | 十項需求，十個合格品中只有一項涵蓋一個需求，未超限 | 九項冗餘，10% 基礎分扣至 0% | 基礎 10%，九項冗餘，結果為 0% | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T05 | D01/R02、R04 | 單元 | U | X、W、Y 全排列；另測 {A,B} 與 {B,C} 各保有獨有需求 | 前組基礎 100%、最小集合 2、準確率 90%，扣分和同分歸屬與順序無關；後組在三需求題為 100% | 逐一比較排列及 128 組窮舉，最小集合、扣分與同分歸屬一致 | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T06 | D02、D09/R03 | 單元 | U/E | X 命中過敏分類、Y 合格；再以不同分類 ID 對照 | X 排除且不扣冗餘，準確率 50%；不同分類 ID 不推導過敏 | 同分類排除且無雙扣。瀏覽器顯示過敏理由並保留 50% | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T07 | D02、D09/R03 | 單元／整合 | U | 指定孕況，X 已核准可用、禁用、需評估、未知或缺值，Y 已核准可用 | 可用時 100%；已確定禁用時 X 排除且只得 Y 的 50%；需評估、未知或缺值均不可視為可用，若無法客觀計分則先修正 | 允許得 100%，禁用只得 50%，未評估、未知或缺值拒絕計分 | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | 正式安全註記另待教師審核 |
| T08 | D09、D10/R03、R06 | 整合 | U | 過敏題缺必要分類、孕況未知且影響資格；首版 RX 帶額外安全限制 | 必要資料不足要區分，先修正才可計分；RX 不啟用額外安全規則，要求修正無效版本 | 缺必要分類或孕況不作安全推定，RX 額外欄位遭拒 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[教師資料](../../tests/teacher-simulation.test.ts) | — |
| T09 | D03/R02、R08 | 單元／瀏覽器 | U/E | 上限 1，草稿選 X、Y 再移除 Y | 超限提交被擋、無分且草稿未鎖；修正為一項後可提交 | 超限顯示錯誤且保留兩項草稿，移除一項再提交得 100% | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T10 | D04/R05、R07 | 單元 | U/E | 確定有解，主動選無法供應 | 準確率 0%，照常算速度 | 庫存有解卻答無法供應時準確率為 0%，速度仍單獨計 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T11 | D04–D06/R05、R07 | 單元 | U/E | 確定無解，主動選無法供應，T=60、t=69 | 準確率 100%、速度 17、總分 97 | 確定無解時 100%，合成 69 秒驗得速度 17、總分 97 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T12 | D04、D09/R03、R05 | 單元／整合 | U/E | X 僅在目錄未上架；替換成已上架但不可選、不安全、超限才能完整覆蓋，或缺分類且可能改變有解判斷 | 前四種在其餘資料完整、無替代品時確定無解；缺必要分類為資料不足。抽題與計分共享資格規則 | 未上架或不可選不算庫存，缺安全資料另判不足。瀏覽器加入架位後新場有解 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T13 | D06、D07/R05、R08、R09 | 整合 | U | A 教師開放題有自然無解與真缺題兩種；B 配額超過有效題數 | A 保留可評分的無解，僅按題型減實際不足題數並記原因；B 阻擋發布。兩模式均無重複 caseId | 個人自然無解保留、按題型減題，教師配額短缺阻擋，案例 ID 不重複 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[教師資料](../../tests/teacher-simulation.test.ts) | — |
| T14 | D08/R06 | 單元 | U/E | RX 三欄完全符合，給不同數量 | 100%，數量不影響結果 | 三欄相符時準確率 100%，數量不影響。教師瀏覽器選得正確 RX | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T15 | D08/R06 | 單元 | U/E | RX 只改學名 | 0% | 改學名得 0%，教師檢討顯示學名不符 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T16 | D08/R06 | 單元 | U | RX 只改劑量 | 0% | 單改劑量得 0% | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T17 | D08/R06 | 單元 | U | RX 只改劑型 ID | 0% | 單改劑型得 0% | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T18 | D08/R06 | 單元 | U | RX 學名前後空白與大小寫、劑量內外空白與大小寫，再測等量異單位及同義藥 | 規範化後相同者 100%；異單位或同義藥未符合字面規則為 0%；劑型 ID 精確比對 | 空白／大小寫正規化有效，異單位與同義詞不推定相同 | Pass | [共用引擎與資料](../../tests/simulation.test.ts) | — |
| T19 | D05、D11/R07 | 單元 | U | T=60、準確率 100%，t=59.9／60／69／120／125；另測半覆蓋且 t=60 | 速度 20／20／17／0／0，總分 100／100／97／80／80；半覆蓋總分 60 | 59.9／60／69／120／125 秒速度為 20／20／17／0／0。兩模式逐題原始欄位與引擎相同 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[時鐘與計分稽核](../../tests/operation.test.ts) | — |
| T20 | D11/R07–R09 | 單元／瀏覽器 | U/E | 題目可操作起至提交含背景與休眠，另有轉場，多題原始分含小數 | 背景與休眠計入，轉場排除，提交後時間凍結。先以原始值加總再顯示一位小數 | Chromium 實際分頁凍結、模擬向前跳時、提交後鎖定及下一題歸零均符合。單元另驗回撥與未先四捨五入 | Partial | [時鐘與計分稽核](../../tests/operation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | Pending Device Validation：iPad Safari 背景及真實休眠 |
| T21 | D12/R08 | 瀏覽器 | E | 提交前 X 改 Y 再加 X，提交後刪除及重送 | 最終 X、Y 計分一次、提交鎖定，下一題草稿獨立 | 可改草稿，成功提交後按鈕停用，下一題清空。重複提交未重計 | Pass | [營業瀏覽器](../../tests/operation.spec.ts) | — |
| T22 | D01、D03/R02、R04 | 單元／瀏覽器 | U/E | 同藥 X 上多架多格並重複選 | 同一藥只選一次，需求 A 只算一次，無重複扣分 | 同一品項兩格點選只有一個清單項，無額外扣分 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T23 | D06、D12/R05、R08 | 瀏覽器 | U/E | 空答提交，另測主動提交無法供應第三次 | 空答阻擋；第三次只提示，依可行性及一般時間公式計分，後續仍可使用 | 草稿取消不計數，空答擋，第三及第四次提示但仍得相同分數 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T24 | D10/R01、R09 | 整合／瀏覽器 | U/E/H | 四組 v1 代碼、舊版無標記 HTML、C-05 成果 | 原代碼、版本、資源和資料格式維持；舊架可讀，C-05 保有 RX-03 與格位 | 四組 v1 代碼及版本讀取成功，無標記與 C-05 HTML 的匯出內容都可重載 | Partial | [v1 檔案回歸](../../tests/teaching-compatibility.test.ts)、[C-05 瀏覽器](../../tests/c05.spec.ts)、[舊版流程](../../tests/flows.spec.ts) | 原生 file:// 受環境政策封鎖 |
| T25 | D10/R01、R02、R07 | 整合 | U/E | 空需求、T≤0 或非有限、缺 ID、重複架位、未知標籤、錯誤題型或版本、破損資源、v1/v2 代碼衝突 | 拒載無效版本並報錯誤位置，無 NaN、靜默映射或覆寫 v1 | 錯誤型別、空需求、非法秒數、配置重複、未知參照、錯版本、資源讀取失敗與衝突均被攔截 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T26 | D11、D12/R01、R09 | 瀏覽器 | E | 同瀏覽器兩個獨立場次、逐題檢討、PNG、重整 | 各自隔離，教師資料不變，無成績上傳；PNG 反映凍結結果，重整結束該場 | 兩位教師模式學生獨立、重整清除、PNG 內容與畫面相同，請求未攜帶姓名、寫入方法或 body | Pass | [營業瀏覽器](../../tests/operation.spec.ts) | — |
| T27 | D04、D06/R01、R05 | 瀏覽器 | U/E | 自由規劃進貨並上架，再開始營業；目錄另有未上架品 | 以該學生已上架且可選的快照供選藥，無須教師代碼或完整教師藥局 | 自由規劃實際進貨上架後抓藥，目錄有貨未上架時不可供應，重開場才納入新架位 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T28 | D06、D07、D13/R05、R08 | 整合 | U | 少量固定已審案例與未授權案例並存，指定題型配額 | 只從已開放、可客觀評分固定案例選取，同場不重複；不即時產生網路建議 | 僅核准清單及相符版本可進場，拒絕未開放、未知或重複案例 | Pass | [個人資料](../../tests/personal-practice.test.ts) | — |
| T29 | D04–D06/R05、R07 | 瀏覽器 | U/E | 有效常見案例，安全必需品確定未上架，選無法供應 | 確定自然無解，準確率 100%，速度一般公式 | 空庫與目錄有貨但未放上架兩種都判自然無解，主動答無法供應得 100% | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T30 | D04–D06/R05、R07 | 瀏覽器 | U/E | 有效常見案例、已上架品可在上限內完整作答，選無法供應 | 準確率 0%，速度一般公式 | 已上架可完整供應時，答無法供應得 0% 準確率 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T31 | D06/R05、R08 | 瀏覽器 | U/E | 同場第三次及之後再選無法供應 | 只提示；本題與後續皆可提交，沒有次數扣分 | 第三與第四次只提示，沒有扣分、封鎖或草稿累計 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T32 | D06、D07/R05、R09 | 整合 | U/E | 配額內一題確定自然無解，題型另有真正短缺 | 自然無解算有效；只記實際短缺，不跨題型補足 | 自然無解仍算有效，純計畫按題型各自保留 1 題並記實際短缺 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T33 | D04、D09、D13/R03、R05 | 整合／瀏覽器 | U/E | 唯一可能選藥缺必要安全標記或正式映射 | 標示資料不足、要求先修正無法客觀計分的案例；不當缺貨或給無解準確率 | 缺映射標成資料不足、不開始作答，未顯示為缺貨 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T34 | D04、D10/R01、R05 | 瀏覽器 | U/E | 輸入有效教師代碼，載入有上架藥品及指定案例的 v2 版本，再輸入姓名 | 完整載入唯讀設定，從預置已上架庫存抓藥 | 教師代碼載入唯讀 C-05 及 RX-03，兩名學生同順序。停用等錯誤無法進場，pool 拒絕 | Pass | [教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | 正式教師代碼仍待提供 |
| T35 | D12/R01、R08 | 瀏覽器 | U/E | 選藥時嘗試變更已發布藥品、架位、案例或答案 | 唯讀教師版本不變，選擇只影響學生草稿 | 資料層深度凍結，瀏覽器操作只產生個別草稿，提交後保留架上品項 | Pass | [教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T36 | D04、D06、D07、D09/R05 | 整合 | U/E | 發布有效版；另外逐題注入無解、資料不足、固定題數與配額不符 | 只有全題有解且題數符合的版本可發布；錯誤列出案例、原因或數量差異 | 完整解版本可載入，無解與安全資料不足攔截。無效題數與參照報欄位、案例及原因 | Pass | [教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | 正式版本仍需教師逐題審核 |
| T37 | D06、D12/R05、R08 | 整合／瀏覽器 | U/E | 正常作答；另提交含無法供應的非允許操作 | UI 無該選項；作答層拒絕非法操作 | 教師 UI 無該選項，場次資料層拒絕 unavailable | Pass | [教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T38 | D01–D05、D08、D11/R02–R07 | 單元／整合 | U | 相同有效 OTC／RX、相同選藥、庫存、上限、T 與 t | 兩模式基礎分、違規、冗餘、準確率、速度及總分一致 | 相同 OTC／RX 輸入同分，兩場次原始作答、檢討及摘要與引擎相符 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[個人資料](../../tests/personal-practice.test.ts)、[教師資料](../../tests/teacher-simulation.test.ts)、[時鐘與計分稽核](../../tests/operation.test.ts) | — |
| T39 | D02、D06/R03、R09 | 瀏覽器 | U/E | 部分覆蓋且已知缺貨，另以已知安全違規作答 | 顯示需求缺口、安全提醒、供應能力與學習回饋，保留正式計分和整場結果 | 部分作答及過敏違規得 50%，分開顯示庫存缺口與供應能力 | Pass | [個人資料](../../tests/personal-practice.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T40 | D11、D12/R07–R09 | 瀏覽器 | U/E | 兩題完成作答，含正確與錯誤選擇 | 完整總成績、逐題作答與解析、準確率、速度及 PNG | 兩題正誤作答、總成績與 PNG 一致；中文長姓名與解析可完整換行及分頁 | Pass | [教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T41 | D04、D12/R01、R08 | 整合／瀏覽器 | U/E | 先記錄包含藥品的個人及教師架位，再選擇、替換、提交 | 原目錄、架位及庫存與提交前完全相同，只有學生草稿及凍結答案更新 | 深凍與整場前後快照不變，返回個人藥局保留原上架，RX-03 維持十格 | Pass | [共用引擎與資料](../../tests/simulation.test.ts)、[個人資料](../../tests/personal-practice.test.ts)、[教師資料](../../tests/teacher-simulation.test.ts)、[營業瀏覽器](../../tests/operation.spec.ts) | — |
| T42 | D10/R01、R09 | 整合／瀏覽器 | U/E/H | 自由規劃選藥、舊七架、C-05 八架、四組 v1 教材代碼、舊／C-05 HTML | 七／八架、上架與成果讀取皆保持相容，舊索引與成果格式維持 | 七架、八架、觸控模擬、欄位及進貨回歸，兩版 HTML 匯出內容可重載 | Partial | [v1 檔案回歸](../../tests/teaching-compatibility.test.ts)、[C-05 瀏覽器](../../tests/c05.spec.ts)、[舊版流程](../../tests/flows.spec.ts) | 原生 file:// 與實體 iPad／Safari 待驗 |
