---
title: "My Pharmacy v25 教師完整操作手冊"
subtitle: "C-05 藥局、藥品教材與教師評量"
date: "初版｜2026 年 12 月 1 日"
lang: zh-TW
---

**適用版本**　My Pharmacy v25 Phase 3 整合版。課堂請使用學校核准的網址與代碼。測試案例及安全資料尚未經教師臨床審核，請勿作為實際用藥建議。

**課前準備**　使用支援 WebGL 的最新版 Chrome 或 Edge。先用課堂設備測試 3D、下載與網路。準備核准的包裝圖片、教材代碼及四表 Excel。需要發布時，另備 GitHub 帳號及儲存庫權限。

## 目錄

1. [系統介紹](#ch1)
2. [新增藥品教材](#ch2)
3. [建立教師藥局教材](#ch3)
4. [建立 OTC／RX 案例教材](#ch4)
5. [學生操作流程](#ch5)
6. [教師檢查與常見錯誤](#ch6)
7. [資料管理與更新](#ch7)
8. [附錄與連結](#appendix)

# 第一章　系統介紹 {#ch1}

| 教材 | 用途 | 教師製作入口 |
| --- | --- | --- |
| 藥品教材 | 讓學生進貨後自行上架 | 管理端，使用藥品教材代碼 |
| 藥局教材 | 提供固定藥架、格位與可選庫存 | Excel 第 03 表，搭配教師代碼 |
| 案例教材 | 定義病人需求、處方、解析與出題順序 | Excel 第 01、02、04 表，與教師藥局一起驗證 |

1. 開啟上課網址。看到「我要管理藥品」「進入我的藥局」及「教師指定藥局」即已抵達學生端。
2. 個人藥局可增刪藥品、上架及開始營業。教師指定藥局按固定順序評量，庫存唯讀。兩種模式均在所有題目完成後顯示成績。
3. 在上課網址後加上 admin/ 可進入教材管理。管理端草稿存在目前瀏覽器及網站的 IndexedDB。學生藥局、姓名與答案在頁面記憶體中，重載會清除本次進度。離開前先下載成果。

![圖 1　學生首頁及教師指定藥局入口](screenshots/annotated/01-home.png){width=95%}

# 第二章　新增藥品教材 {#ch2}

## 藥品與包裝

4. 開啟管理端，在「教材主題」清單按既有名稱可開啟同一瀏覽器保存的草稿。換裝置時攜帶來源檔、圖片及上次匯出的 ZIP。
5. 按「新增教材藥品」。示範使用 DEMO 藥品 ID A10BA02，填英文學名、劑量及劑型，按範本該列原文核對。商品名可填課程顯示名稱；選擇 OTC／RX 分類。
6. 在「正面包裝圖片」選擇具使用權的圖片，檢視「圖片顯示」。圖 4 使用專案封面做為示範包裝。調整完整顯示或裁切後按「新增藥品」，確認清單出現品項。
7. 重複新增。要變更品項，從清單選「編輯」後按「儲存修改」。刪除草稿前先確認沒有其他需要的主題使用它，再按「移除」。查核學名、劑量與劑型以避免重複。

![圖 2　管理端新增教材藥品](screenshots/annotated/02-admin.png){width=95%}

![圖 3　填寫藥品欄位](screenshots/annotated/03-medicine.png){width=95%}

![圖 4　包裝圖片設定與預覽](screenshots/annotated/04-image.png){width=95%}

## 主題與發布包

8. 填「主題名稱」及六位英數混合「主題代碼」。勾選藥品，按「儲存主題草稿」，看到「主題草稿已儲存」後可重載確認。本手冊的 MAN25A 供本地示範。
9. 開啟該主題，按「驗證並匯出發布包」。到瀏覽器下載清單找 ZIP。解壓後查看 public/teaching/index.json、新的 versions/ JSON 及 images/（如有）。核對索引中代碼的版本路徑。
10. 若驗證顯示代碼衝突，從最新公開索引確認用途。已發布代碼綁定既有版本。要修改教材內容，建立新版本並採用新代碼。

![圖 5　設定主題代碼並勾選藥品](screenshots/annotated/05-topic.png){width=95%}

![圖 6　核對草稿並匯出發布包](screenshots/annotated/06-export.png){width=95%}

## GitHub 上傳與學生進貨

11. 登入 GitHub，開啟正式儲存庫，在 **Code** 頁用分支選單確認最新 main。輸入新分支名，如 teaching/2026-12-class-a，選 **Create branch**。若無權限，將 ZIP、課程名稱與代碼交維護者。
12. 在新分支進入 public/teaching。用 **Add file → Upload files** 把新 JSON 與圖片放在正確目錄。開啟最新 index.json 的編輯畫面，只新增本次 codes 項目。保留其他代碼及路徑。按 **Commit changes** 時確認目標為新分支。
13. 點 **Compare & pull request**。檢查 base 為 main，compare 為新分支。在 **Files changed** 核對版本及圖片，並確認既有檔案完整。在 **Checks** 或 **Actions** 確認教材驗證與測試成功，交維護者審核。
14. 維護者合併且 Pages 部署成功後，在私人視窗開啟學生站。選「我要管理藥品」→「從已知的代碼進貨」，填實際代碼並按「預覽進貨」。核對後按「確認進貨」，應顯示「進貨完成」。回首頁選「我要管理藥品」→「管理藥品清單」，確認已匯入品項。圖 8 使用測試瀏覽器讀取實際匯出 ZIP。

![圖 7　GitHub 實際上傳路徑的未登入畫面，需有分支寫入權限才能上傳](screenshots/annotated/github-upload.png){width=95%}

![圖 8　學生預覽藥品後確認進貨](screenshots/annotated/07-import.png){width=95%}

# 第三章　建立教師藥局教材 {#ch3}

15. 回學生首頁按「進入我的藥局」。C-05 有顧客入口、服務櫃檯、調劑區及八個架位（OTC-01～05、RX-01～03）。按「入口視角」可查看入場動線。位置清單前有「＋」表示可建立藥架。
16. 選「＋ RX-01」建架，再選 RX-01 和「開啟 RX-01 藥架」。在藥品清單按「選擇」，點 3D 藥架的空格。下方「格位資訊」應顯示學名。再次點該格可查看藥品標籤。
17. 已上架的格位可整格替換或移除。返回總覽後，按「下載 HTML 成果」可保存唯讀展示結果，或按「開始營業」進入個人練習。

![圖 9　八架 C-05 空間與入口](screenshots/annotated/08-c05.png){width=95%}

![圖 10　選擇藥品後點 3D 格位](screenshots/annotated/09-place.png){width=95%}

![圖 11　格位資訊顯示已上架的藥品](screenshots/original/10-stocked.png){width=95%}

18. 開啟 Excel「03_教師藥局」，填與第 04 表一致的教師版本名稱、C-05 藥架、格位 1–10 與第 02 表的藥品 ID。每架每格限一列，同品可放不同格。
19. 第五欄選「是」允許學生取用，選「否」保留藥盒但鎖定。逐題比對，第 01 表的每項必要需求或處方都應在可選庫存中有完整解。
20. 依第四章轉換並送 GitHub 審核。教師固定藥局和案例透過 Excel 與轉換器發布，由維護者審核並合併。
21. 學生選「教師指定藥局」，輸入教師代碼，按「載入教師藥局」。核對載入版本後填姓名，按「開始評量」。學生只能使用指定架位與固定案例順序。

![圖 12　03_教師藥局工作簿預覽](screenshots/annotated/workbook-3.png){width=95%}

![圖 13　輸入教師代碼，DEMO31 僅供測試](screenshots/annotated/teacher-code.png){width=95%}

![圖 14　確認版本、填姓名並開始評量](screenshots/annotated/teacher-name.png){width=95%}

# 第四章　建立 OTC／RX 案例教材 {#ch4}

## 四表範本

22. 到整合版儲存庫的 docs/v25/ 選《My_Pharmacy_v25_教師案例編輯模板.xlsx》，按 **Download raw file**。在 Excel 另存含日期與版本的副本。此 .xlsx 無需巨集。保留工作表名稱、表頭及下拉規則，原 15 表另行備份。
23. 在「01_案例編輯」參考 OTC_DEMO_01。填唯一「案例編號」、題型 OTC 及標題。病人稱呼與對話一起填或一起留空。留空會使用中性問候。「題目／處方內容」填學生首次確認後看到的正式需求。
24. OTC 填「教師解析」、「目標秒數」（正整數）、「個人練習開放」（是／否）、「OTC 需求」（第 04 表字典 ID，可用半形分號分隔）、「OTC 過敏分類」（如適用）、「懷孕狀態」（是／否／未知）、「OTC 最大種類數」及「審核狀態」。RX 正確藥品欄留空。臨床資料須由教師複核來源。
25. 參考 RX_DEMO_01，填唯一案例編號、RX 題型、標題、病人稱呼與對話、正式處方、解析、目標秒數、個人練習開放與審核狀態。在「RX 正確藥品」填第 02 表藥品 ID，核對處方與該品的學名、劑量、劑型。RX 比對單一藥品，OTC 欄留空。
26. 在「02_藥品資料」填唯一藥品 ID、英文學名、商品名、劑量、劑型、藥理分類、適應症、懷孕安全代碼、教師備註與審核狀態。ID 是引用鍵，商品名供顯示，個人模式以學名、劑量、劑型比對。適應症可填多個字典 ID，以半形分號分隔。確認無映射時依範本填「無」。未知用藥資訊須由教師核實。
27. 在「03_教師藥局」按第三章配置藥品。在「04_課程設定」填教材名稱、教師版本、個人練習版本、案例來源版本、OTC／RX 題數、教師測試代碼及整份教材審核。用「個人順序」與「教師順序」欄分別設定題序，留空即略過。核對個人題數和已納入題型，待審列的兩種順序都留空。
28. 範本狀態 DEMO_NOT_APPROVED。轉換器會檢查測試教材格式、映射及有貨解，臨床安全決策由教師審核。新增字典值或安全分類須交教師與維護者確認並建立版本。

![圖 15　01_案例編輯中的 OTC 與 RX 範例](screenshots/annotated/workbook-1.png){width=95%}

![圖 16　02_藥品資料的欄位和 ID](screenshots/annotated/workbook-2.png){width=95%}

![圖 17　04_課程設定中的版本、題數和排序](screenshots/annotated/workbook-4.png){width=95%}

## Windows 轉換

29. 安裝 Node.js 24 LTS 與 Python 3.12。Python 安裝選項保留 **Python Launcher**。從 GitHub 選維護者指定的整合分支，按 **Code → Download ZIP** 並解壓。把工作簿副本放到含 package.json 的專案根目錄，命名 class-cases.xlsx。
30. 在檔案總管進入該根目錄，按右鍵「在終端機中開啟」，在 PowerShell 依序貼上以下指令。

```powershell
node --version
py -3 --version
npm.cmd ci
py -3 -m pip install --user openpyxl==3.1.5
py -3 scripts/teacher-workbook.py ".\class-cases.xlsx" --output ".\teacher-output-01"
npm.cmd exec tsx -- scripts/validate-teacher-workbook.ts ".\teacher-output-01\simulation"
```

31. Linux／macOS 在同一層執行 npm run teaching:convert -- ./class-cases.xlsx --output ./teacher-output-01，先安裝 openpyxl==3.1.5。輸出應顯示「四表驗證通過」，並新增 conversion-report.json 及 simulation/。每次使用新的目錄，放於 public/ 與 teaching/ 之外。第二道驗證成功時沒有錯誤輸出。

![圖 18　實際轉換成功的輸出](screenshots/annotated/convert-ok.png){width=95%}

## 讀取錯誤

32. 根據錯誤的表名、列、欄位、原因及建議，修正工作簿副本並換新輸出目錄。

| 錯誤 | 要檢查的欄位 | 修正方式 |
| --- | --- | --- |
| 案例 ID 重複 | 01 表案例編號 | 改成唯一 ID，同步更新 04 表引用 |
| 缺少 RX 正確藥品 | 01 表 RX 正確藥品 | 從 02 表選一筆符合處方的 ID |
| OTC 需求缺漏 | 01 表 OTC 需求 | 填第 04 表中已核對的需求 ID |
| 格位重複 | 03 表版本、藥架及格位 | 每架每格只留一列 |
| 安全分類未對應 | 02 表分類／安全代碼 | 對照字典並請教師核對來源 |
| 教師題目無完整解 | 03 表可選庫存、01 表需求／處方 | 補齊可選庫存後重跑 |
| 審核狀態不允許 | 01、02、04 表審核欄 | 待審案例留空出題順序，交教師複核 |

![圖 19　副本故意重複案例 ID 的實際錯誤](screenshots/annotated/convert-error.png){width=95%}

## 送審與發布

33. 檢查 conversion-report.json 的工作簿雜湊、審核標記與題目納入清單。確認新版本及代碼未使用，且檔案沒有學生姓名或成績。從最新主線建立教材分支。
34. 把新 simulation/versions/〈版本〉.json 及 simulation/dialogue/teacher/〈版本〉.json 加至 public/simulation/ 對應目錄。將新代碼項目合併入最新索引。保留舊代碼、清單及版本檔。只有同時更新全站個人練習時，才成對更新 personal.json 與根目錄 dialogue.json。
35. 維護者可執行 npm.cmd exec tsx -- scripts/validate-teacher-workbook.ts public/simulation，再開 PR。於 **Files changed** 確認舊教材及 public/teaching/ 完整。等 Actions 及 Pages 成功後，用新代碼完整試答。
36. 正式上課前逐題驗收 OTC、RX 與下載。使用測試案例時，確認操作和成績卡均顯示未經臨床審核警語。

# 第五章　學生操作流程 {#ch5}

37. **個人練習**　從首頁完成進貨與上架，回總覽按「開始營業」。缺藥題仍可出現。如果自己藥局無法供應，選「抱歉，這個我們藥局沒有賣」，再按「提交答案」。
38. **教師評量**　用教師代碼及姓名開始。病人從入口走到櫃檯，點頭上「！」或「與病人對話」。選「了解需求，開始服務」才會開始計時，顯示耐心條及正式需求。超時仍可作答，「重看需求」維持原計時。
39. **OTC**　打開藥架，從目錄定位藥盒。點目錄只會高亮。點 3D 藥盒開啟「藥品標籤」，按「確定選擇」才加入購物籃。重複藥品會去重，種類數受題目限制。
40. **RX**　查看處方箋，再點架上的 3D 藥盒及確認。藥袋只保留一項，選另一項會替換。作答期間庫存不扣減。
41. 點「提交答案」只顯示服務完成。用「接待下一位」繼續，最後按「結束營業，查看成果」。在成績視窗選「查看詳細解析」或「下載成績卡」。確認含姓名的 PNG 只交給指定對象。

![圖 20　病人從入口進入 C-05](screenshots/original/patient-arrival.png){width=95%}

![圖 21　櫃前驚嘆號與對話入口](screenshots/annotated/patient-at-counter.png){width=95%}

![圖 22　確認需求才開始計時](screenshots/annotated/dialogue.png){width=95%}

![圖 23　3D 藥品標籤與選藥確認](screenshots/annotated/otc-label.png){width=95%}

![圖 24　OTC 購物籃及提交答案](screenshots/annotated/otc-basket.png){width=95%}

![圖 25　單題服務後接待下一位](screenshots/annotated/next.png){width=95%}

![圖 26　RX 處方箋](screenshots/annotated/prescription.png){width=95%}

![圖 27　確認藥品後的 RX 藥袋](screenshots/annotated/rx-bag.png){width=95%}

![圖 28　最終成績及下載選項](screenshots/annotated/results.png){width=95%}

![圖 29　詳細解析](screenshots/original/analysis.png){width=95%}

![圖 30　實際下載的 PNG 成績卡，姓名為測試文字](screenshots/original/score-card.png){width=95%}

# 第六章　教師檢查與常見錯誤 {#ch6}

| 問題 | 原因及檢查 | 解決方式 |
| --- | --- | --- |
| 代碼找不到 | 入口不符、代碼停用或尚未部署 | 區分藥品代碼與教師代碼，核對六位字元及部署 |
| 版本不一致 | 瀏覽器內容或索引與發布版本不同 | 確認 Pages 部署 SHA，再用私人視窗重試 |
| 藥品不在架上 | 只進貨，或第 03 表缺少位置 | 個人模式先上架，教師模式修正並發新版本 |
| 3D 無法載入 | WebGL 未啟用或資源不足 | 關閉其他分頁，啟用圖形加速，改用相容裝置 |
| 病人沒出現 | 仍在規劃或場景載入中 | 按「開始營業」等病人入場，必要時用備援對話入口 |
| 點藥盒沒反應 | 尚未確認對話、空格或不可選 | 確認需求後點目錄定位可選格，再點 3D 藥盒 |
| 案例被排除 | 未指定順序或供應／映射不足 | 檢查報告、01、02、04 表，請教師補核 |
| 映射不完整 | 學名、劑量、劑型或字典不符 | 核對藥品 ID、三欄及安全字典，再轉換 |
| Excel 轉換失敗 | 工作表變更、依賴缺失或輸出已存在 | 還原工作表及表頭，安裝 openpyxl，換新輸出目錄 |
| Actions 失敗 | 教材不變性、資料驗證或測試失敗 | 在失敗步驟保存訊息，修正分支後重跑 |
| PNG 下載失敗 | 評量未完成或下載受限 | 完成題目，檢查瀏覽器下載設定後重試 |

# 第七章　資料管理與更新 {#ch7}

42. 將原始 Excel、審核後的版本副本、轉換報告和 ZIP 備份至學校授權的位置，檔名包含日期與版本。管理端草稿屬目前瀏覽器與網站來源，請定期另存。
43. GitHub 與 Pages 中的教材 JSON、圖片、版本及代碼可公開讀取。學生姓名、成績 PNG、作答與課堂名冊請留在學校核准的私有位置。
44. 停用教材時，把對應索引中的 active 設為 false，保留原代碼、版本路徑及檔案。通知使用舊教材的班級。若修正內容，發布新版本及新代碼。
45. 程式誤發布時，由維護者建立回復 PR，依相同 CI 與 Pages 流程驗收。如果是教材錯誤，以停用或發布新修訂版處理，避免損及歷史課程。驗收管理端、進貨和舊版成品。

# 附錄與連結 {#appendix}

- [正式儲存庫](https://github.com/mypharmacytmu/my-pharmacy)
- [GitHub 上傳檔案官方說明](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository)
- [GitHub 建立 Pull Request 官方說明](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/creating-a-pull-request)
- [PR #2 的 C-05 設計來源](https://github.com/mypharmacytmu/my-pharmacy/pull/2)
- [教師工作簿範本](../v25/My_Pharmacy_v25_教師案例編輯模板.xlsx)
- [截圖清單與來源](SCREENSHOT_INDEX.md)
- [Phase 3 工程驗收報告](../v25/PHASE3_INTEGRATION_REPORT.md)

網頁圖來自 Chromium 操作。四表圖由實際 XLSX 讀取，桌面 Microsoft Excel 下拉互動、Windows 指令及實體 iPad／Safari 待人工驗收。
