import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../forms';
import { blobDataUrl, imageFromBlob, maxImageBytes, maxImageSide, validateMedicineImageFile } from '../images';
import { readMedicineImageRecords, loadPrivateMedicineImage, removeTrackedMedicineImage, type MedicineImageRecord } from '../google/case-images';
import { uploadTrackedMedicineImage } from '../google/drive';
import { googleSession } from '../google/session';
import type { MedicineReference } from '../simulation/model';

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
            .then(() => { setPending(undefined); setNotice(effective ? '新檔案已上傳並取代目前草稿關聯；舊檔保留供歷史版本使用。' : '案例藥品圖片已上傳為私人草稿。'); setRevision((value) => value + 1); })
            .catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
        }}>{busy ? '處理中…' : effective ? '上傳並替換' : '上傳私人草稿'}</button>
        {pending && <button disabled={busy} onClick={() => setPending(undefined)}>取消待上傳圖片</button>}
        {effective && <button disabled={busy} onClick={() => {
          if (!confirm(`移除 ${selected.id} 的草稿圖片關聯？既有已發布版本不受影響。`)) return;
          setBusy(true); setError(''); setNotice('');
          void removeTrackedMedicineImage(selected.id, current?.imageId)
            .then(() => { setNotice('草稿圖片關聯已移除；Drive 舊檔未刪除。'); setRevision((value) => value + 1); })
            .catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
        }}>移除草稿圖片</button>}
      </div>
    </>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
