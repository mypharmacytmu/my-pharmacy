import { useState, type FormEvent } from 'react';
import { forms } from '../model';
import type { MedicineReference, PregnancyStatus } from '../simulation/model';
import { stableId, type Bank, type Dictionary } from './model';
import { MedicineImageManager } from './medicine-image-manager';

export interface MedicineDraft {
  id: string;
  genericName: string;
  brand: string;
  strength: string;
  dosageFormId: string;
  drugClassId: string;
  indicationIds: string[];
  pregnancyStatus: PregnancyStatus;
}

const blankMedicine = (): MedicineDraft => ({ id: '', genericName: '', brand: '', strength: '', dosageFormId: '',
  drugClassId: '', indicationIds: [], pregnancyStatus: 'unknown' });

export function medicineDraft(bank: Bank, medicine: MedicineReference): MedicineDraft {
  return { id: medicine.id, genericName: medicine.genericName, brand: bank.brands[medicine.id] ?? '', strength: medicine.strength,
    dosageFormId: medicine.dosageFormId, drugClassId: medicine.drugClassId ?? '', indicationIds: [...(medicine.indicationIds ?? [])],
    pregnancyStatus: medicine.pregnancyStatus ?? 'unknown' };
}

export function upsertCatalogMedicine(bank: Bank, dictionary: Dictionary, input: MedicineDraft, editingId?: string): Bank {
  const value = { ...input, id: input.id.trim(), genericName: input.genericName.trim(), brand: input.brand.trim(),
    strength: input.strength.trim(), drugClassId: input.drugClassId.trim() };
  if (!stableId.test(value.id)) throw new Error('藥品 ID 必須為 1–80 字元，只能使用英數字、底線或連字號。');
  if (editingId && value.id !== editingId) throw new Error('既有藥品 ID 不可重新指派；若是不同藥品，請建立新 ID。');
  const duplicate = bank.medicines.find(({ id }) => id.toLowerCase() === value.id.toLowerCase() && id !== editingId);
  if (duplicate) throw new Error(`藥品 ID 已存在：${duplicate.id}。請使用「編輯」修改既有資料。`);
  if (!value.genericName || !value.strength) throw new Error('英文學名與劑量為必填。');
  if (!forms.some(([id]) => id === value.dosageFormId)) throw new Error('請選擇有效劑型。');
  const activeClasses = new Set(dictionary.drugClasses.filter(({ status }) => status === 'active').map(({ id }) => id));
  const activeIndications = new Set(dictionary.indications.filter(({ status }) => status === 'active').map(({ id }) => id));
  if (!activeClasses.has(value.drugClassId)) throw new Error(`找不到有效藥理分類：${value.drugClassId || '未填寫'}。`);
  const unknown = value.indicationIds.filter((id) => !activeIndications.has(id));
  if (unknown.length) throw new Error(`找不到有效適應症：${unknown.join('、')}。`);
  if (!['allowed', 'contraindicated', 'review', 'unknown'].includes(value.pregnancyStatus)) throw new Error('懷孕安全代碼無效。');
  const medicine: MedicineReference = { id: value.id, genericName: value.genericName, strength: value.strength,
    dosageFormId: value.dosageFormId, drugClassId: value.drugClassId, indicationIds: [...new Set(value.indicationIds)],
    pregnancyStatus: value.pregnancyStatus };
  const medicines = editingId ? bank.medicines.map((item) => item.id === editingId ? medicine : item) : [...bank.medicines, medicine];
  const brands = { ...bank.brands };
  if (value.brand) brands[value.id] = value.brand;
  else delete brands[value.id];
  return { ...bank, medicines, brands };
}

export function MedicineCatalogAdmin({ bank, dictionary, persist, perform }: {
  bank: Bank;
  dictionary: Dictionary;
  persist: (next: Bank, feedback: string) => Promise<void>;
  perform: (action: () => Promise<void> | void) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<MedicineReference | 'new'>();
  const initial = editing === 'new' ? blankMedicine() : editing ? medicineDraft(bank, editing) : undefined;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!initial || !editing) return;
    const editingId = editing === 'new' ? undefined : editing.id;
    const data = new FormData(event.currentTarget);
    const next: MedicineDraft = { id: String(data.get('id') ?? ''), genericName: String(data.get('genericName') ?? ''),
      brand: String(data.get('brand') ?? ''), strength: String(data.get('strength') ?? ''),
      dosageFormId: String(data.get('dosageFormId') ?? ''), drugClassId: String(data.get('drugClassId') ?? ''),
      indicationIds: data.getAll('indicationIds').map(String), pregnancyStatus: String(data.get('pregnancyStatus')) as PregnancyStatus };
    if (editingId && !confirm(`確認更新藥品 ID ${editingId}？引用此 ID 的新案例、格位與教案會使用更新後資料；歷史發布快照不會被改寫。`)) return;
    void perform(async () => {
      const updated = upsertCatalogMedicine(bank, dictionary, next, editingId);
      await persist(updated, editingId ? `藥品 ${editingId} 已更新。` : `藥品 ${next.id.trim()} 已新增。`);
      setEditing(undefined);
    });
  }
  const shown = bank.medicines.filter((medicine) => `${medicine.id} ${medicine.genericName} ${bank.brands[medicine.id] ?? ''}`
    .toLowerCase().includes(query.toLowerCase()));
  return <>
    <section className="bank-preview">
      <h2>共用藥品字典</h2>
      <p>案例、組卷格位、圖片與藥品教案都以穩定藥品 ID 關聯。新增遇到重複 ID 會停止；修改既有資料必須使用明確的「編輯」。</p>
      <div className="actions"><button className="primary" onClick={() => setEditing('new')}>新增藥品</button>
        <a className="button-link" href="#cases">使用 Excel 批次匯入</a></div>
      <label>搜尋藥品 ID、學名或商品名<input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="bank-scroll"><table><thead><tr><th>藥品 ID</th><th>英文學名</th><th>商品名</th><th>劑量／劑型</th><th>分類</th><th>操作</th></tr></thead>
        <tbody>{shown.map((medicine) => <tr key={medicine.id}><td>{medicine.id}</td><td>{medicine.genericName}</td>
          <td>{bank.brands[medicine.id] || '—'}</td><td>{medicine.strength}／{medicine.dosageFormId}</td>
          <td>{medicine.drugClassId || '—'}</td><td><button onClick={() => setEditing(medicine)}>編輯 {medicine.id}</button></td></tr>)}</tbody>
      </table></div>
    </section>
    {initial && <form className="bank-editor" key={editing === 'new' ? 'new' : editing?.id} onSubmit={submit}>
      <h2>{editing === 'new' ? '新增藥品' : `編輯藥品 ${editing?.id}`}</h2>
      <div className="bank-grid">
        <label>藥品 ID<input name="id" required defaultValue={initial.id} readOnly={editing !== 'new'} /></label>
        <label>英文學名<input name="genericName" required defaultValue={initial.genericName} /></label>
        <label>商品名<input name="brand" defaultValue={initial.brand} /></label>
        <label>劑量<input name="strength" required defaultValue={initial.strength} /></label>
        <label>劑型<select name="dosageFormId" required defaultValue={initial.dosageFormId}><option value="">選擇劑型</option>
          {forms.map(([id, zh, en]) => <option key={id} value={id}>{zh}／{en}</option>)}</select></label>
        <label>藥理分類<select name="drugClassId" required defaultValue={initial.drugClassId}><option value="">選擇藥理分類</option>
          {dictionary.drugClasses.filter(({ status }) => status === 'active').map((term) => <option key={term.id} value={term.id}>{term.id} · {term.label}</option>)}</select></label>
        <label>懷孕安全<select name="pregnancyStatus" defaultValue={initial.pregnancyStatus}><option value="allowed">可使用</option>
          <option value="contraindicated">禁忌</option><option value="review">需評估</option><option value="unknown">資料不足</option></select></label>
      </div>
      <fieldset><legend>適應症（可複選）</legend><div className="check-list">{dictionary.indications.filter(({ status }) => status === 'active').map((term) =>
        <label key={term.id}><input type="checkbox" name="indicationIds" value={term.id} defaultChecked={initial.indicationIds.includes(term.id)} /> {term.id} · {term.label}</label>)}</div></fieldset>
      <div className="actions"><button className="primary">{editing === 'new' ? '確認新增藥品' : `確認更新 ${editing?.id}`}</button>
        <button type="button" onClick={() => setEditing(undefined)}>取消</button></div>
    </form>}
    <MedicineImageManager medicines={bank.medicines} />
  </>;
}
