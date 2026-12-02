# Phase 1 效能檢查

2026 年 12 月 2 日，以 Codex 雲端的 Chromium 156 和本機 Vite 產出測試。主機 cgroup 約 4 vCPU、32 GiB。冷啟動使用獨立 browser context，WebGL 使用軟體渲染。此數據量測本機頁面、渲染及測試裝置，未測 GitHub Pages 的 CDN 或實體教室網路。

## 單人與管理端

| 量測項目 | 結果 |
| --- | ---: |
| 首頁冷啟動實際傳輸量（Resource Timing，含 HTTP 額外開銷） | 505,567 B |
| 首頁壓縮內容／解壓後內容 | 503,167 B／1,423,663 B |
| 首頁到封面解碼 | 601 ms |
| 進 C-05 到第一幀 | 1,158 ms |
| DEMO31 按載入到姓名欄 | 150 ms |
| 3 個並行 context，C-05 到第一幀 | 966–1,376 ms |
| 3 個並行 context，DEMO31 按載入到姓名欄 | 131–332 ms |

建置產物另以 Node zlib 離線壓縮，單位為十進位 kB。

| 代表資源 | 原始 | gzip | Brotli |
| --- | ---: | ---: | ---: |
| Three.js 共用 JS | 1,196.1 | 328.9 | 252.7 |
| 學生入口 JS | 50.8 | 16.8 | 14.3 |
| 題庫管理 JS（量測時的建置） | 38.9 | 13.2 | 11.5 |
| Excel 瀏覽器解析 JS | 45.0 | 12.7 | 11.3 |

題庫數量用合成案例測量，以 CDP 取 GC 後 JS heap。數字含頁面本身，未包含瀏覽器總 RSS、GPU 或原生記憶體。

| 本機案例草稿數 | 清單顯示 | JS heap |
| ---: | ---: | ---: |
| 10 | 937 ms | 4.05 MB |
| 100 | 938 ms | 4.52 MB |
| 500 | 916 ms | 6.11 MB |

## 獨立工作階段情境

各工作階段使用獨立 context，並行開啟首頁、載入 DEMO31 並等待姓名欄。下表由批次開始計時，包含 browser context 建立與本機 CPU 排程。這些情境未並行啟動 3D 或進行作答。

| 工作階段 | 完成 | P50／P95 | 批次總時間 |
| ---: | ---: | ---: | ---: |
| 30 | 30／30 | 28.3／29.4 秒 | 29.7 秒 |
| 50 | 50／50 | 50.8／52.5 秒 | 53.5 秒 |
| 100 | 0／100，均逾時 | 無 | 80.4 秒 |

100 組未通過此環境的情境測試。數據不能用來保證 GitHub Pages 的容量，也未得出 30、50 或 100 台實體裝置的 WebGL 並行上限。DEMO32 原始處方、分類與教師審核尚未通過，因此真實 DEMO32 載入時間未測。另有瀏覽器測試將 Phase 1 匯出的獨立測試評量掛到測試索引，成功載入姓名頁。

重現命令

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4175 --strictPort
PHARMACY_CHROMIUM=/usr/bin/chromium node scripts/measure-case-bank.mjs
PHARMACY_MEASURE_GROUPS=30,50,100 PHARMACY_CHROMIUM=/usr/bin/chromium node scripts/measure-case-bank.mjs
```
