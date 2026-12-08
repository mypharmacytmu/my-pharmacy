import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../forms';
import { blobDataUrl, imageFromBlob, maxImageBytes, maxImageSide, validateMedicineImageFile } from '../images';
import { readMedicineImageRecords, loadPrivateMedicineImage, removeTrackedMedicineImage, type MedicineImageRecord } from '../google/case-images';
import { syncMedicineImagesFromDrive, uploadTrackedMedicineImage, type MedicineImageSyncResult } from '../google/drive';
import { googleSession } from '../google/session';
import type { MedicineReference } from '../simulation/model';
import { readBank } from './storage';
import { syncPersonalPracticePool } from '../google/personal-practice-pool';

type PendingImage = { dataUrl: string; blob: Blob; sourceName: string; sourceBytes: number };

export function MedicineImageManager({ medicines }: { medicines: readonly MedicineReference[] }) {
  const [medicineId, setMedicineId] = useState(medicines[0]?.id ?? '');
  const [records, setRecords] = useState(new Map<string, MedicineImageRecord>());
  const [preview, setPreview] = useState('');
  const [pending, setPending] = useState<PendingImage>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [syncResult, setSyncResult] = useState<MedicineImageSyncResult>();
  const selected = medicines.find(({ id }) => id === medicineId);
  const current = records.get(medicineId);
  const effective = current?.status !== 'removed' && current?.fileId ? current : undefined;
  const shownImage = pending?.dataUrl ?? preview;
  const fileDescription = useMemo(() => effective
    ? `${effective.mimeType} · ${(effective.byteSize / 1024).toFixed(1)} KB · ${effective.width}×${effective.height} px`
    : '', [effective]);

  useEffect(() => {
    if (!googleSession() || !medicineId) return;
    const controller = new AbortController();
    setError(''); setPreview(''); setPending(undefined);
    void readMedicineImageRecords(controller.signal).then(async (next) => {
      if (controller.signal.aborted) return;
      setRecords(next);
      const record = next.get(medicineId);
      if (!record?.fileId || record.status === 'removed') return;
      const blob = await loadPrivateMedicineImage(record.fileId, controller.signal);
      if (!controller.signal.aborted) setPreview(await blobDataUrl(blob));
    }).catch((reason) => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [medicineId, revision]);

  if (!googleSession()) return <section className="bank-preview"><h2>案例藥品照片</h2>
    <p>照片只儲存在團隊私人 Google Drive；請先完成 Google 雲端登入。Excel 匯入不需要內嵌圖片。</p></section>;

  return <section className="bank-preview medicine-image-manager" aria-labelledby="case-medicine-image-title">
    <h2 id="case-medicine-image-title">案例藥品照片</h2>
    <p>照片綁定穩定藥品 ID。草稿保持私人；評量發布時只公開該版本實際引用的圖片。替換與移除不會刪除歷史版本使用的 Drive 檔案。</p>
    <button disabled={busy} onClick={() => {
      setBusy(true); setError(''); setNotice(''); setSyncResult(undefined);
      void syncMedicineImagesFromDrive(medicines)
        .then(async (result) => {
          setSyncResult(result); setRevision((value) => value + 1);
          setNotice(`圖片資料夾掃描完成：新增或替換 ${result.linked.length} 張，已是最新 ${result.unchanged.length} 張，需處理 ${result.issues.length} 個檔案。`);
          if (result.linked.length) {
            try {
              const bank = await readBank();
              const synced = await syncPersonalPracticePool(bank, crypto.randomUUID());
              setNotice(`圖片同步完成；學生個人練習也已更新為 ${synced.cases} 題、${synced.medicines} 種藥品。`);
            } catch (reason) {
              setError(`圖片已連動到 medicine_id，但個人練習更新失敗，學生仍使用上一個可用版本。可到題庫頁按「重試同步個人練習題庫」。${errorText(reason)}`);
            }
          }
        })
        .catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
    }}>同步圖片資料夾</button>
    <p><small>依檔名 case-藥品ID-UUID 配對目前藥品；同一 ID 採 Drive 修改時間最新的 PNG、JPEG 或 WebP。無效檔案只列出原因，不會建立錯誤關聯。</small></p>
    {syncResult && <div role="status" aria-label="圖片同步結果">
      {syncResult.linked.length > 0 && <p>已連動：{syncResult.linked.map(({ medicineId, fileName }) => `${medicineId} ← ${fileName}`).join('；')}</p>}
      {syncResult.unchanged.length > 0 && <p>已是最新：{syncResult.unchanged.map(({ medicineId }) => medicineId).join('、')}</p>}
      {syncResult.issues.length > 0 && <ul>{syncResult.issues.map(({ fileName, reason }, index) => <li key={`${fileName}-${index}`}>{fileName}：{reason}</li>)}</ul>}
    </div>}
    <label>藥品 ID<select value={medicineId} onChange={(event) => setMedicineId(event.target.value)}>
      <option value="">選擇藥品</option>
      {medicines.map((medicine) => <option key={medicine.id} value={medicine.id}>{medicine.id} · {medicine.genericName} · {medicine.strength}</option>)}
    </select></label>
    {selected && <>
      <p>{effective ? `目前圖片：${fileDescription}` : '目前沒有案例藥品圖片。'}</p>
      <p><small>支援 PNG、JPG/JPEG、WebP；原始檔上限 {(maxImageBytes / 1_000_000).toFixed(0)} MB，處理後最長邊不超過 {maxImageSide} px。Excel 欄位維持不變，可匯入後再補圖。</small></p>
      <label>{effective ? '選擇替換圖片' : '選擇新增圖片'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
        if (!file) return;
        setError(''); setNotice('');
        void Promise.resolve().then(async () => {
          validateMedicineImageFile(file);
          const dataUrl = await imageFromBlob(file);
          const blob = await (await fetch(dataUrl)).blob();
          setPending({ dataUrl, blob, sourceName: file.name, sourceBytes: file.size });
        }).catch((reason) => setError(errorText(reason)));
      }} /></label>
      {pending && <p role="status">待上傳：{pending.sourceName} · {(pending.sourceBytes / 1024).toFixed(1)} KB。確認前不會變更 Drive。</p>}
      {shownImage && <img className="medicine-image-preview" src={shownImage} alt={`${selected.genericName}（${selected.id}）案例藥品照片預覽`} />}
      <div className="actions">
        <button className="primary" disabled={!pending || busy} onClick={() => {
          if (!pending) return;
          setBusy(true); setError(''); setNotice('');
          const extension = pending.blob.type === 'image/jpeg' ? 'jpg' : pending.blob.type.split('/')[1] || 'webp';
          void uploadTrackedMedicineImage(selected.id, pending.blob, `case-${selected.id}-${crypto.randomUUID()}.${extension}`, current?.imageId)
            .then(async () => {
              setPending(undefined); setRevision((value) => value + 1);
              try {
                const synced = await syncPersonalPracticePool(await readBank(), crypto.randomUUID());
                setNotice(`圖片已連動；學生個人練習題庫已更新（${synced.cases} 題）。舊 Drive 圖片保留供歷史版本使用。`);
              } catch (reason) {
                setError(`圖片已上傳並連動，但個人練習題庫同步失敗，學生仍使用上一個可用版本。請到題庫頁重試同步。${errorText(reason)}`);
              }
            })
            .catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
        }}>{busy ? '處理中…' : effective ? '上傳並替換' : '上傳私人草稿'}</button>
        {pending && <button disabled={busy} onClick={() => setPending(undefined)}>取消待上傳圖片</button>}
        {effective && <button disabled={busy} onClick={() => {
          if (!confirm(`移除 ${selected.id} 的草稿圖片關聯？既有已發布版本不受影響。`)) return;
          setBusy(true); setError(''); setNotice('');
          void removeTrackedMedicineImage(selected.id, current?.imageId)
            .then(async () => {
              setRevision((value) => value + 1);
              try {
                const synced = await syncPersonalPracticePool(await readBank(), crypto.randomUUID());
                setNotice(`圖片關聯已移除並更新學生個人練習題庫（${synced.cases} 題）；Drive 舊檔未刪除。`);
              } catch (reason) {
                setError(`圖片關聯已移除，但個人練習題庫同步失敗，學生仍使用上一個可用版本。請到題庫頁重試同步。${errorText(reason)}`);
              }
            })
            .catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
        }}>移除草稿圖片</button>}
      </div>
    </>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
