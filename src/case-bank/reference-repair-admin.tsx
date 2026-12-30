import { useState } from 'react';
import type { Bank, Dictionary } from './model';
import { missingMedicineReferences, repairMedicineReferences } from './reference-repair';
import { buildPersonalPracticePayload, syncPersonalPracticePool } from '../google/personal-practice-pool';
import { googleSession } from '../google/session';
import { readBank } from './storage';
import { loadBankCatalog } from './catalog';
import { clearPublicSheetsCache } from '../google/published';
import { publishSingleDictionaryItem } from '../google/dictionary-publication';

export function ReferenceRepairAdmin({ bank, dictionary, official, dictionaries, perform, onRepair, onCatalogUpdated }: {
  bank: Bank; dictionary: Dictionary; official: Dictionary; dictionaries: ReadonlyMap<string, Dictionary>;
  perform: (action: () => Promise<void> | void) => Promise<void>;
  onRepair: (next: Bank) => Promise<void>;
  onCatalogUpdated: (catalog: Awaited<ReturnType<typeof loadBankCatalog>>) => void;
}) {
  const issues = missingMedicineReferences(bank, dictionaries);
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [status, setStatus] = useState('');
  const [checkError, setCheckError] = useState('');
  const [newTerm, setNewTerm] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const choices = [...new Map(issues.map((issue) => [JSON.stringify([issue.kind, issue.id]), issue])).entries()];
  const choice = choices.find(([key]) => key === newTerm)?.[1];
  async function inspect(sync: boolean, skipMissingImages = false) {
    setStatus(''); setCheckError('');
    try {
      await clearPublicSheetsCache();
      const [latest, catalog] = await Promise.all([readBank(), loadBankCatalog()]);
      if (latest.updatedAt !== bank.updatedAt) throw new Error('其他教師已更新資料；請重新整理本頁。');
      const payload = await buildPersonalPracticePayload(latest, crypto.randomUUID(), new Map(), catalog.dictionaries);
      if (sync) {
        const result = await syncPersonalPracticePool(latest, crypto.randomUUID(), { skipMissingImages });
        setStatus(`同步完成：${result.cases} 題、${result.medicines} 種藥品。` + (result.skippedImages.length ? '\n下列 Drive 圖片找不到或無權存取，本次學生版本不顯示照片；私人原始紀錄未變更：\n' + result.skippedImages.map(({ medicineId, fileId }) => medicineId + '：' + fileId).join('\n') : ''));
      } else setStatus(`資料檢查通過：${payload.caseCount} 題、${payload.medicineCount} 種藥品。尚未發布；仍須通過圖片與雲端寫入驗證。`);
    } catch (error) { setCheckError(error instanceof Error ? error.message : String(error)); }
  }
  return <section className="bank-preview" aria-labelledby="reference-repair-title">
    <h2 id="reference-repair-title">題庫資料檢查與修正</h2>
    {issues.length ? <>
      <p role="alert">發現 {issues.length} 筆無法對應的藥品分類。請核對原教材或藥品資料後，逐筆指定正確分類；尚未確認前不會變更任何資料或公開題庫。</p>
      <div className="bank-scroll"><table><thead><tr><th>藥品 ID／商品名</th><th>欄位</th><th>原分類 ID</th><th>修正為</th></tr></thead><tbody>
        {issues.map((issue) => <tr key={issue.key}><td>{issue.medicineId} · {bank.brands[issue.medicineId] || bank.medicines.find(({ id }) => id === issue.medicineId)?.genericName}</td>
          <td>{issue.kind === 'indications' ? '適應症' : '藥理／過敏分類'}</td><td>{issue.id}</td>
          <td><select aria-label={issue.medicineId + ' ' + issue.id + ' 修正分類'} value={replacements[issue.key] ?? ''} onChange={(event) =>
            setReplacements((old) => ({ ...old, [issue.key]: event.target.value }))}>
            <option value="">尚未確認</option>{dictionary[issue.kind].filter(({ status }) => status === 'active').map(({ id, label }) => <option key={id} value={id}>{id} · {label}</option>)}
          </select></td></tr>)}
      </tbody></table></div>
      <p>修正分類會影響未來依分類作答的案例，請由教師確認語意正確。歷史發布快照不會改寫。若原分類 ID 確實代表新的分類，請使用下方新增功能，不要選擇語意不同的既有分類。</p>
      <button className="primary" disabled={issues.some(({ key }) => !replacements[key])} onClick={() => {
        if (!confirm('確認已逐一核對所有分類？將儲存修正並嘗試同步個人練習題庫。')) return;
        void perform(async () => {
          await onRepair(repairMedicineReferences(bank, dictionaries, dictionary, replacements));
          setReplacements({});
        });
      }}>確認修正並儲存</button>
      {googleSession() && <details><summary>原分類 ID 正確，需新增至正式字典</summary>
        <label>缺少的分類 ID<select value={newTerm} onChange={(event) => { setNewTerm(event.target.value); setNewLabel(''); }}>
          <option value="">請選擇</option>{choices.map(([key, issue]) => <option key={key} value={key}>{issue.kind === 'indications' ? '適應症' : '藥理分類'} · {issue.id}</option>)}
        </select></label>
        <label>教師確認的分類名稱<input value={newLabel} onChange={(event) => setNewLabel(event.target.value)} /></label>
        <p>新增後，此 ID 在新字典版本中才可使用。原有藥品參照不需改寫；既有案例與評量保留原版本。</p>
        <button disabled={!choice || !newLabel.trim()} onClick={() => {
          if (!choice || !confirm(`確認新增正式分類 ${choice.id}：${newLabel.trim()}？請先核實其教學語意。`)) return;
          void perform(async () => {
            const latest = await readBank();
            if (latest.updatedAt !== bank.updatedAt) throw new Error('其他教師已更新資料；請重新整理本頁。');
            await publishSingleDictionaryItem(official, { kind: choice.kind, id: choice.id, label: newLabel });
            await clearPublicSheetsCache();
            const refreshed = await loadBankCatalog();
            onCatalogUpdated(refreshed);
            setNewTerm(''); setNewLabel('');
            setStatus('分類已發布；請處理其餘缺漏後，再檢查並同步個人練習題庫。');
          });
        }}>確認新增正式分類</button>
      </details>}
    </> : <>
      <p>目前未發現無法對應的藥品分類。可先檢查個人練習題庫完整性，再同步至學生端。</p>
      {googleSession() && <div className="actions">
        <button onClick={() => void perform(() => inspect(false))}>檢查個人練習題庫</button>
        <button onClick={() => void perform(() => inspect(true))}>重試同步個人練習題庫</button>
        <button onClick={() => { if (confirm('僅略過 Drive 回報找不到（404）的照片，並以無照片版本發布個人練習。私人照片紀錄不變，其他同步錯誤仍會中止。確認繼續？')) void perform(() => inspect(true, true)); }}>重試同步（略過找不到的照片）</button>
      </div>}
    </>}
    {status && <p role="status" style={{ whiteSpace: 'pre-line' }}>{status}</p>}
    {checkError && <><p className="error" role="alert" style={{ whiteSpace: 'pre-line' }}>{checkError}</p>
      <p>如藥品安全或必填資料缺漏，請至<a href="#catalog">藥品與字典</a>編輯對應藥品；若 Google 授權失效，請重新登入。既有公開題庫不會因檢查失敗而被替換。</p></>}
  </section>;
}
