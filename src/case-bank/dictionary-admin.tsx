import { useState, type FormEvent } from 'react';
import { unzipSync } from 'fflate';
import { download } from '../download';
import { dictionaryChanges, dictionaryKinds, dictionaryReferences, usableDictionaryDraft, validateDictionaryTransition,
  type Bank, type Dictionary, type DictionaryKind, type Term } from './model';
import { dictionaryWorkbook, inspectDictionaryWorkbook } from './dictionary-workbook';
import { loadBankCatalog } from './catalog';
import { packageDictionary } from './publication';
import { googleSession } from '../google/session';
import { prepareDictionaryAddition, publishSingleDictionaryItem, type DictionaryAddition, type PreparedDictionaryAddition } from '../google/dictionary-publication';
import { clearPublicSheetsCache } from '../google/published';

const names = { indications: '適應症', drugClasses: '藥理分類' };
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type Catalog = Awaited<ReturnType<typeof loadBankCatalog>>;

export async function readLimitedWorkbook(file: File) {
  if (!file.name.toLowerCase().endsWith('.xlsx') || file.size > 8_000_000) throw new Error('請選擇 8 MB 以下的 .xlsx 檔案。');
  let size = 0;
  let entries = 0;
  unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: ({ originalSize }) => {
    size += originalSize;
    if (++entries > 500 || size > 32_000_000) throw new Error('工作簿解壓後過大，請清理多餘的資料或圖片。');
    return false;
  } });
  const { default: readWorkbook } = await import('read-excel-file/browser');
  return readWorkbook(file);
}

export function DictionaryAdmin({ bank, catalog, perform, persist, onPublished }: {
  bank: Bank;
  catalog: Catalog;
  perform: (action: () => Promise<void> | void) => Promise<void>;
  persist: (value: Bank, notice: string) => Promise<void>;
  onPublished: (catalog: Catalog) => void;
}) {
  const official = catalog.dictionary;
  const draft = usableDictionaryDraft(bank, official);
  const editing = draft?.dictionary ?? official;
  const stale = bank.dictionaryDraft && !draft && !catalog.dictionaries.has(bank.dictionaryDraft.dictionary.version);
  const pinned = Boolean(draft && bank.revisions.some((item) => item.taxonomyVersion === draft.dictionary.version));
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<{ kind: DictionaryKind; term?: Term }>();
  const [usage, setUsage] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof inspectDictionaryWorkbook>>();
  const [previewStamp, setPreviewStamp] = useState('');
  const [versionQuestion, setVersionQuestion] = useState(false);
  const [direct, setDirect] = useState<DictionaryAddition>({ kind: 'indications', id: '', label: '' });
  const [directPreview, setDirectPreview] = useState<PreparedDictionaryAddition>();
  const [directResult, setDirectResult] = useState<{ version: string; publishedAt: string; item: string }>();

  async function save(next: Dictionary) {
    if (stale) throw new Error('請先處理過時草稿，避免覆蓋新版字典。');
    if (pinned) throw new Error('已有案例綁定此草稿版本。請先發布此版本，或還原匯入前的備份。');
    const latest = await loadBankCatalog();
    if (latest.dictionary.version !== official.version) throw new Error('網站已發布新版字典。請重新整理後核對差異。');
    const dictionary = { ...next, version: draft?.dictionary.version ?? 'taxonomy-' + crypto.randomUUID() };
    validateDictionaryTransition(official, dictionary);
    await persist({ ...bank, dictionaryDraft: { baseVersion: official.version, dictionary } }, `字典修改已儲存至${googleSession() ? '雲端' : '本機'}草稿。`);
    setPreview(undefined);
  }

  function exportExcel(dictionary: Dictionary, status: string, template = false, source = official.version) {
    const bytes = dictionaryWorkbook(dictionary, source, status, template);
    download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: xlsxType }), `${dictionary.version}-${status}.xlsx`);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const form = new FormData(event.currentTarget);
    const term: Term = { id: editor.term?.id ?? String(form.get('id')).trim(),
      label: String(form.get('label')).trim(), status: form.get('status') === 'deprecated' ? 'deprecated' : 'active' };
    if (!editor.term && editing[editor.kind].some(({ id }) => id.toLowerCase() === term.id.toLowerCase())) {
      void perform(() => { throw new Error('分類 ID 重複：' + term.id); }); return;
    }
    if (editor.term?.status !== term.status && term.status === 'deprecated') {
      const references = dictionaryReferences(bank, editor.kind, term.id);
      if (!confirm(`停用 ${term.id}？目前有 ${references.cases.length} 筆案例與 ${references.medicines.length} 筆藥品引用。`)) return;
    }
    const nextTerms = editor.term ? editing[editor.kind].map((row) => row.id === term.id ? term : row) : [...editing[editor.kind], term];
    void perform(async () => { await save({ ...editing, [editor.kind]: nextTerms }); setEditor(undefined); });
  }

  return <>
    <div className="bank-grid">
      <p>網站已發布字典 <strong>{official.version}</strong></p>
    <p>{googleSession() ? '私人主資料庫字典' : '本機字典'} <strong>{draft?.dictionary.version ?? (stale ? bank.dictionaryDraft!.dictionary.version : '尚無草稿')}</strong>
        {draft && (draft.approvedAt ? (googleSession() ? ' · 已核准，將固定於評量快照' : ' · 已核准待發布') : ' · 未發布草稿')}</p>
      <p>適應症 {editing.indications.length} 筆 · 藥理分類 {editing.drugClasses.length} 筆</p>
    </div>
    {googleSession() && <section className="bank-preview" aria-labelledby="direct-dictionary-title">
      <h2 id="direct-dictionary-title">新增單一項目並直接發布</h2>
      <p>明確確認後才會建立完整、不可變的新字典版本。新資料可使用新項目；既有案例與評量快照不會追溯修改。</p>
      <div className="bank-grid">
        <label>項目類型<select value={direct.kind} onChange={(event) => {
          setDirect({ ...direct, kind: event.target.value as DictionaryKind }); setDirectPreview(undefined); setDirectResult(undefined);
        }}><option value="indications">適應症</option><option value="drugClasses">藥理分類</option></select></label>
        <label>分類 ID<input value={direct.id} onChange={(event) => {
          setDirect({ ...direct, id: event.target.value }); setDirectPreview(undefined); setDirectResult(undefined);
        }} /></label>
        <label>顯示名稱<input value={direct.label} onChange={(event) => {
          setDirect({ ...direct, label: event.target.value }); setDirectPreview(undefined); setDirectResult(undefined);
        }} /></label>
      </div>
      <button type="button" onClick={() => void perform(async () => {
        setDirectPreview(await prepareDictionaryAddition(official, direct)); setDirectResult(undefined);
      })}>檢查新增內容</button>
      {directPreview && <div>
        <p>即將新增：{names[directPreview.item.kind]} <strong>{directPreview.item.id}</strong>（{directPreview.item.label}，active）</p>
        <p>目前正式版本 {directPreview.base.version} → 新版本 {directPreview.dictionary.version}</p>
        <p>新版本共適應症 {directPreview.dictionary.indications.length} 筆、藥理分類 {directPreview.dictionary.drugClasses.length} 筆。</p>
        <button type="button" className="primary" onClick={() => void perform(async () => {
          const result = await publishSingleDictionaryItem(official, direct);
          await clearPublicSheetsCache();
          const latest = await loadBankCatalog();
          if (latest.dictionary.version !== result.dictionary.version)
            throw new Error('發布完成後重新讀取的目前字典版本不一致，請勿重複送出並聯絡管理者。');
          onPublished(latest);
          setDirectResult({ version: result.dictionary.version, publishedAt: result.publishedAt, item: `${names[direct.kind]} ${result.item.id}（${result.item.label}）` });
          setDirectPreview(undefined); setDirect({ kind: direct.kind, id: '', label: '' });
        })}>確認新增並直接發布</button>{' '}
        <button type="button" onClick={() => setDirectPreview(undefined)}>返回修改</button>
      </div>}
      {directResult && <p role="status">已發布 {directResult.item} · 新版本 {directResult.version}
        {directResult.publishedAt && ` · ${new Date(directResult.publishedAt).toLocaleString('zh-TW')}`}</p>}
    </section>}
    {pinned && <p>此草稿已綁定案例，可核准與匯出。內容會固定至發布，以保護這些案例的分類快照。</p>}
    {stale && <div>
      <p role="alert">本機草稿基於 {bank.dictionaryDraft!.baseVersion}。網站已有新版，請先下載備份並對照最新版。</p>
      <button onClick={() => exportExcel(bank.dictionaryDraft!.dictionary, '過時草稿', false, bank.dictionaryDraft!.baseVersion)}>下載過時草稿</button>
      <button disabled={bank.revisions.some((item) => item.taxonomyVersion === bank.dictionaryDraft!.dictionary.version)}
        onClick={() => { if (confirm('確認捨棄過時字典草稿？')) void perform(() => persist({ ...bank, dictionaryDraft: undefined }, '已捨棄過時字典草稿。')); }}>捨棄未使用的過時草稿</button>
    </div>}
    <div className="actions">
      <button onClick={() => exportExcel(official, '已發布')}>下載目前正式字典 Excel</button>
      <button disabled={!draft} onClick={() => exportExcel(editing, '未發布草稿')}>下載本機字典 Excel</button>
      <button onClick={() => exportExcel(official, '空白模板', true)}>下載空白字典模板</button>
    </div>
    <label>上傳新版字典 Excel<input type="file" accept=".xlsx" onChange={(event) => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      setPreview(undefined);
      if (file) void perform(async () => {
        const latest = await loadBankCatalog();
        setPreview(inspectDictionaryWorkbook(await readLimitedWorkbook(file), latest.dictionary,
          latest.dictionary.version === official.version ? editing : latest.dictionary, latest.dictionaries));
        setPreviewStamp(bank.updatedAt);
      });
    }} /></label>
    {preview && <section className="bank-preview">
      <h2>字典匯入預覽</h2>
      <p>現有 {preview.changes.existing} · 新增 {preview.changes.added} · 名稱修改 {preview.changes.renamed} · 停用 {preview.changes.deprecated}</p>
      {preview.conflicts.length > 0 && <p>新版已變更的衝突項目：{preview.conflicts.join('、')}</p>}
      {preview.sinceSource && <p>來源至正式版：新增 {preview.sinceSource.added}、改名 {preview.sinceSource.renamed}、停用 {preview.sinceSource.deprecated}。</p>}
      <ul>{preview.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
      {preview.changes.impacted.map(({ id, kind }) => <Reference key={kind + id} bank={bank} kind={kind} id={id} />)}
      <button disabled={Boolean(preview.issues.length || pinned || stale || previewStamp !== bank.updatedAt)}
        onClick={() => void perform(() => save(preview.next))}>確認套用至本機字典草稿</button>{' '}
      <button onClick={() => setPreview(undefined)}>取消套用</button>
    </section>}
    <label>搜尋分類<input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    {dictionaryKinds.map((kind) => <div key={kind} className="bank-scroll">
      <h2>{names[kind]}</h2>
      <button disabled={Boolean(stale || pinned)} onClick={() => setEditor({ kind })}>新增{names[kind]}</button>
      <table><thead><tr><th>ID</th><th>顯示名稱</th><th>狀態</th><th>操作</th></tr></thead>
        <tbody>{editing[kind].filter(({ id, label }) => (id + ' ' + label).toLowerCase().includes(query.toLowerCase())).map((term) => <tr key={term.id}>
          <td>{term.id}</td><td>{term.label}</td><td>{term.status}</td><td>
            <button disabled={Boolean(stale || pinned)} onClick={() => setEditor({ kind, term })}>編輯 {term.id}</button>{' '}
            <button onClick={() => setUsage(usage === kind + term.id ? '' : kind + term.id)}>引用 {term.id}</button>
            {usage === kind + term.id && <Reference bank={bank} kind={kind} id={term.id} />}
          </td>
        </tr>)}</tbody>
      </table>
    </div>)}
    {editor && <form className="bank-editor" key={editor.kind + editor.term?.id} onSubmit={submit}>
      <h2>{editor.term ? '編輯' : '新增'}{names[editor.kind]}</h2>
      <label>分類 ID<input name="id" required defaultValue={editor.term?.id} readOnly={Boolean(editor.term)} /></label>
      <label>顯示名稱<input name="label" required defaultValue={editor.term?.label} /></label>
      <label>分類狀態<select name="status" defaultValue={editor.term?.status ?? 'active'}><option>active</option><option>deprecated</option></select></label>
      <button className="primary">儲存分類</button>{' '}<button type="button" onClick={() => setEditor(undefined)}>取消編輯</button>
    </form>}
    <div className="actions">
      <button disabled={!draft || Boolean(draft.approvedAt)} onClick={() => setVersionQuestion(true)}>檢查並建立新版本</button>
      {draft?.approvedAt && !googleSession() && <button onClick={() => void perform(async () => {
        const bytes = await packageDictionary(draft, await loadBankCatalog());
        download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), draft.dictionary.version + '-字典審核包.zip');
      })}>匯出字典審核包</button>}
    </div>
    {versionQuestion && draft && <section className="bank-preview">
      <p>請確認名稱、適應症語意及過敏分類對照已由教師審核。字典核准不代表任何藥品或處方已核准。</p>
      <button onClick={() => void perform(async () => {
        const latest = await loadBankCatalog();
        if (latest.dictionary.version !== draft.baseVersion) throw new Error('目前正式版本已更新，請先重整字典。');
        validateDictionaryTransition(latest.dictionary, draft.dictionary);
        await persist({ ...bank, dictionaryDraft: { ...draft, approvedAt: new Date().toISOString() } }, '本機字典版本已核准，尚未正式發布。');
        setVersionQuestion(false);
      })}>確認教師核准</button>{' '}<button onClick={() => setVersionQuestion(false)}>取消核准</button>
    </section>}
  </>;
}

function Reference({ bank, kind, id }: { bank: Bank; kind: DictionaryKind; id: string }) {
  const references = dictionaryReferences(bank, kind, id);
  return <p>{id} 引用 · 案例：{references.cases.join('、') || '無'} · 藥品：{references.medicines.join('、') || '無'}</p>;
}
