import { useEffect, useState, type FormEvent } from 'react';
import { c05Positions } from '../c05';
import { download } from '../download';
import { slots } from '../model';
import { validateTeacherPublication } from '../simulation/teacher-publication';
import { prescriptionAnswerIds } from '../simulation/model';
import { SimulationValidationError } from '../simulation/validation';
import { loadBankCatalog, loadPublishedHistory, loadLibrary, readLibraryRevision, readPublic } from './catalog';
import { blankBank, revisionKey, usableDictionaryDraft, validateBackup, type Assessment, type Bank, type Dictionary, type Revision, type SlotDesign } from './model';
import { packageAssessment, prepareAssessment } from './publication';
import { readBank, saveBank } from './storage';
import { headers, inspectWorkbook, sheetNames } from './workbook';
import { DictionaryAdmin, readLimitedWorkbook } from './dictionary-admin';
import { applyCaseUpdate, assessmentCaseIds, caseEnabled, latestCases, migrateBank } from './latest';
import { mergeLibraryMedicines, packageLibrary } from './library';
import { inspectSlotDesignWorkbook, slotDesignWorkbook } from './placements';
import { evaluateFeasibility, incompleteScoringMedicineIds, availableInventory } from '../simulation/engine';
import './style.css';
import { googleSession } from '../google/session';
import { publishPreparedAssessment } from '../google/google-publication-store';
import { publicSheetsRepository } from '../google/published';
import { syncPersonalPracticePool } from '../google/personal-practice-pool';
import { PrivateBankSavedPracticeSyncError } from '../google/private-bank';
import { MedicineCatalogAdmin } from './medicine-admin';
import { publishSlotDesign } from '../google/slot-design-publication';

export type BankTab = 'catalog' | 'cases' | 'slots' | 'assessments';
type Catalog = Awaited<ReturnType<typeof loadBankCatalog>>;
type History = Awaited<ReturnType<typeof loadPublishedHistory>>;
const base = import.meta.env.BASE_URL;
const emptyHistory: History = { published: [], usage: new Map() };
const emptyAssessment = (): Assessment => ({ name: '', code: '', version: '', selected: [], selectedCaseIds: [], racks: [], active: true, schedule: { kind: 'fixed' } });
function message(error: unknown) {
  if (error instanceof SimulationValidationError) {
    const context = error.caseId ? '案例 ' + error.caseId + '。' : '';
    const medicines = error.medicineIds?.length ? '相關藥品 ID：' + error.medicineIds.join('、') + '。' : '';
    const reason = error.code === 'unsolvable' ? '教師藥局沒有完整可選的作答組合。'
      : ['indeterminate', 'insufficient_data'].includes(error.code) ? '教學或安全資料不足。' : error.message;
    return context + reason + medicines;
  }
  return error instanceof Error ? error.message : String(error);
}
const date = (text: string) => text ? new Date(text).toLocaleString('zh-TW') : '尚未儲存';


export default function CaseBankAdmin({ tab }: { tab: BankTab }) {
  const [state, setState] = useState<Bank>(blankBank);
  const [catalog, setCatalog] = useState<Catalog>();
  const [history, setHistory] = useState(emptyHistory);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [library, setLibrary] = useState<Awaited<ReturnType<typeof loadLibrary>>>();
  const effective = catalog && (usableDictionaryDraft(state, catalog.dictionary)?.dictionary ?? catalog.dictionary);
  useEffect(() => {
    let detached = false;
    Promise.all([readBank(), loadBankCatalog(), loadLibrary()]).then(async ([stored, loaded, publicLibrary]) => {
      const snapshots = await loadPublishedHistory(loaded);
      const published = [...new Map([...snapshots.published, ...publicLibrary.published].map((item) => [revisionKey(item), item])).values()];
      let merged = stored;
      let conflict = '';
      try { merged = { ...stored, ...mergeLibraryMedicines(publicLibrary, stored) }; }
      catch (failure) { conflict = message(failure) + '。已保留本機資料，送審前請處理同 ID 藥品衝突。'; }
      const verified = merged.updatedAt ? validateBackup(merged, loaded.dictionary, published, loaded.dictionaries) : merged;
      let migrated = migrateBank(verified, published);
      if (stored.updatedAt && stored.caseBankPhase !== 2 && !conflict && !detached) {
        migrated = { ...migrated, updatedAt: new Date(Math.max(Date.now(), Date.parse(stored.updatedAt) + 1)).toISOString() };
        await saveBank(migrated, stored.updatedAt);
      }
      if (!detached) {
        setState(migrated); setCatalog(loaded); setHistory({ ...snapshots, published }); setLibrary(publicLibrary);
        if (conflict) setError(conflict);
      }
    }).catch((failure) => { if (!detached) setError(message(failure)); })
      .finally(() => { if (!detached) setLoading(false); });
    return () => { detached = true; };
  }, []);

  async function perform(action: () => Promise<void> | void) {
    setError('');
    setNotice('');
    setBusy(true);
    try { await action(); } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function persist(next: Bank, feedback: string) {
    const previous = state.updatedAt;
    const updatedAt = new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();
    const saved = { ...next, updatedAt };
    try { await saveBank(saved, previous); }
    catch (failure) {
      if (!(failure instanceof PrivateBankSavedPracticeSyncError)) throw failure;
      setState(saved);
      setError(message(failure));
      return;
    }
    setState(saved);
    setNotice(feedback);
  }

  return <section className="bank-workspace">
    <h1>{tab === 'catalog' ? '藥品與字典' : tab === 'cases' ? '案例題庫' : tab === 'slots' ? '組卷格位' : '教師評量'}</h1>
    <p>{googleSession() ? '草稿同步至團隊私人 Google 試算表；每次儲存都會檢查雲端版本，避免靜默覆寫。' : '本機原型模式：尚未發布的資料只供 IndexedDB 遷移測試，不是團隊權威草稿。'}</p>
    <p>最後更新 {date(state.updatedAt)}{catalog && ' · 分類字典 ' + catalog.dictionary.version}</p>
    <p><a href={base + 'CASE_BANK_GUIDE.html'}>開啟題庫操作手冊</a> · <a href={base + 'CASE_BANK_GUIDE.pdf'}>PDF</a></p>
    {loading && <p role="status">正在讀取題庫…</p>}
    {catalog && <>
      <fieldset className="bank-panel" disabled={busy}>
        <legend>{tab === 'catalog' ? '共用主資料' : tab === 'cases' ? '案例、修訂與匯入' : tab === 'slots' ? '依組卷編號維護格位' : '選題、檢查與發布'}</legend>
        {tab === 'catalog' && effective && <><MedicineCatalogAdmin bank={state} dictionary={effective} perform={perform} persist={persist} />
          <DictionaryAdmin bank={state} catalog={catalog} perform={perform} persist={persist} onPublished={(next) => setCatalog(next)} /></>}
        {tab === 'cases' && effective && library && <><CaseList library={library} bank={state} history={history} dictionary={effective} perform={perform} persist={persist} />
          <details className="bank-preview" open={location.hash === '#import'}><summary>Excel 批次匯入案例與共用藥品</summary>
            <ImportForm bank={state} catalog={catalog} history={history} perform={perform} persist={persist} /></details>
          {!googleSession() && <details className="bank-preview" open={location.hash === '#publish'}><summary>舊案例庫發布包相容流程</summary>
            <LibraryRelease bank={state} library={library} history={history} perform={perform} persist={persist} /></details>}</>}
        {tab === 'slots' && catalog && <SlotManagement bank={state}
          publishedAssessments={Object.fromEntries(Object.entries(catalog.index.codes).map(([code, entry]) => [code, entry.manifest]))}
          perform={perform} persist={persist} />}
        {tab === 'assessments' && <><ReleaseForm bank={state} catalog={catalog} history={history} perform={perform} persist={persist} />
          {googleSession() && <CloudPublicationOverview />}</>}
      </fieldset>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status" className="bank-feedback">{notice}</p>}
  </section>;
}

type Actions = {
  bank: Bank;
  history: History;
  perform: (action: () => Promise<void> | void) => Promise<void>;
  persist: (next: Bank, feedback: string) => Promise<void>;
};

function CaseList({ bank, history, dictionary, library, persist, perform }: Actions & {
  dictionary: Dictionary; library: Awaited<ReturnType<typeof loadLibrary>>;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState('');
  const [archive, setArchive] = useState<Revision[]>([]);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<{ row?: Revision; copy: boolean }>();
  const [syncNotice, setSyncNotice] = useState('');
  const records = [...new Map([...bank.revisions, ...history.published].map((item) => [revisionKey(item), item])).values()];
  const latest = latestCases(records);
  const shown = [...latest.values()].filter((item) => (item.caseId + ' ' + item.question.title).toLowerCase().includes(query.toLowerCase()) &&
    (!kind || item.question.kind === kind) && (!status || caseEnabled(bank, item) === (status === 'active')));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(shown.length / 30) - 1));
  return <>
    <div className="bank-grid">
      <label>搜尋 ID 或標題<input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
      <label>題型<select value={kind} onChange={(event) => { setKind(event.target.value); setPage(0); }}>
        <option value="">全部題型</option><option value="otc">OTC</option><option value="prescription">RX</option>
      </select></label>
      <label>狀態<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
        <option value="">全部狀態</option><option value="active">啟用</option><option value="inactive">停用</option>
      </select></label>
    </div>
    <button className="primary" onClick={() => setEditor({ copy: false })}>新增案例</button>
    {googleSession() && <button onClick={() => void perform(async () => {
      setSyncNotice('');
      const latestBank = await readBank();
      const synced = await syncPersonalPracticePool(latestBank, crypto.randomUUID());
      // A retry reads the authoritative saved bank and makes a fresh immutable pool version.
      setSyncNotice(`個人練習題庫同步完成：${synced.cases} 題、${synced.medicines} 種藥品。`);
    })}>重試同步個人練習題庫</button>}
    {syncNotice && <p role="status">{syncNotice}</p>}
    {editor && <CaseEditor key={editor.row ? revisionKey(editor.row) + String(editor.copy) : 'new'} dictionary={dictionary}
      revision={editor.row} copy={editor.copy} bank={bank} publishedIds={history.published.map(({ caseId }) => caseId)}
      onCancel={() => setEditor(undefined)} onSave={(row) => void perform(async () => {
        const result = editor.copy ? { revisions: [...bank.revisions, { ...row, status: latest.get(row.caseId)?.status ?? row.status }], result: '更新' }
          : applyCaseUpdate(bank, row, latest.get(row.caseId));
        await persist({ ...bank, revisions: result.revisions }, result.result === '略過' ? '內容相同，未建立新版本。' :
          googleSession() ? '案例已儲存；個人練習題庫已自動同步。' : '本機案例草稿已儲存。');
        setEditor(undefined);
      })} />}
    <p>共 {shown.length} 筆案例 · 第 {currentPage + 1} 頁</p>
    <div className="actions"><button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一頁</button>
      <button disabled={(currentPage + 1) * 30 >= shown.length} onClick={() => setPage(currentPage + 1)}>下一頁</button></div>
    <ul className="bank-list">
      {shown.slice(currentPage * 30, (currentPage + 1) * 30).map((item) => {
        const id = item.caseId;
        const active = caseEnabled(bank, item);
        const key = revisionKey(item);
        const row = Object.hasOwn(library.index.cases, id) ? library.index.cases[id] : undefined;
        const activeState = active ? 'active' : 'inactive';
        const status = item.stage === 'published' && (!row || row.active === active) ? '已正式發布'
          : bank.exportedCases?.includes(key) || (item.stage === 'published' && bank.exportedCaseStates?.[id] === activeState)
            ? '發布包已匯出，但尚未正式發布'
            : item.stage === 'published' || history.published.some((record) => record.caseId === id) ? '有尚未發布的修改' : '本機草稿';
        return <li key={id}>
          <strong>{item.question.title}</strong>
          <p>{id} · {item.question.kind === 'otc' ? 'OTC' : 'RX'} · {active ? '啟用' : '停用'} · {status} · {date(item.updatedAt)}</p>
          <div className="actions">
            <button onClick={() => {
              if (detail === id) { setDetail(''); return; }
              void perform(async () => {
                const known = new Set(records.map(revisionKey));
                setArchive(await Promise.all((row?.history ?? []).filter((ref) => !known.has(id + '/' + ref.revisionId))
                  .map((ref) => readLibraryRevision(id, ref))));
                setDetail(id);
              });
            }}>歷史版本</button>
            <button onClick={() => setEditor({ row: item, copy: false })}>編輯案例</button>
            <button onClick={() => {
              if (active && !confirm('停用此案例？已發布評量會繼續使用原內容。')) return;
              const exportedCaseStates = { ...bank.exportedCaseStates }; delete exportedCaseStates[id];
              void perform(() => persist({ ...bank, exportedCaseStates, caseStatus: { ...bank.caseStatus, [id]: active ? 'inactive' : 'active' } }, '案例狀態已儲存。'));
            }}>{active ? '停用' : '啟用'}</button>
          </div>
          {detail === id && <div>
            {[...records.filter((record) => record.caseId === id), ...archive].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              .map((record) => <details key={revisionKey(record)}>
                <summary>{date(record.updatedAt)} · {record.stage === 'published' ? '已正式發布' : '本機草稿'}</summary>
                <p>分類 {record.taxonomyVersion} · 正式評量 {(history.usage.get(revisionKey(record)) ?? []).join('、') || '無'}</p>
                <p>{record.question.title} · {record.question.prompt}</p>
                {revisionKey(record) !== key && <dl>
                  <dt>此版內容與答案</dt><dd>{caseContent(record)}</dd>
                  <dt>最新版內容與答案</dt><dd>{caseContent(item)}</dd>
                </dl>}
                <button onClick={() => setEditor({ row: record, copy: true })}>複製為最新草稿</button>
              </details>)}
          </div>}
        </li>;
      })}
    </ul>
    {!shown.length && <p>沒有符合條件的案例。</p>}
  </>;
}

function caseContent(revision: Revision) {
  const question = revision.question;
  const answers = question.kind === 'prescription' ? prescriptionAnswerIds(question) :
    [...question.requiredIndicationIds, '過敏：' + question.allergyDrugClassIds.join('、'),
      '懷孕：' + question.pregnancy, '上限：' + question.maxDistinctMedicines];
  return [question.title, question.prompt, question.explanation, revision.dialogue?.speech,
    answers.join('、'), question.targetSeconds + ' 秒'].filter(Boolean).join(' · ');
}

function LibraryRelease({ bank, history, library, perform, persist }: Actions & { library: Awaited<ReturnType<typeof loadLibrary>> }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const rows = [...latestCases([...bank.revisions, ...history.published]).values()].filter((row) => {
    const current = Object.hasOwn(library.index.cases, row.caseId) && library.index.cases[row.caseId];
    return (row.stage === 'draft' || current && caseEnabled(bank, row) !== current.active) &&
      (row.question.title + ' ' + row.caseId).toLowerCase().includes(query.toLowerCase());
  });
  async function publish(ids: readonly string[]) {
    const [catalog, fresh] = await Promise.all([loadBankCatalog(), loadLibrary()]);
    if (JSON.stringify(fresh.index) !== JSON.stringify(library.index)) throw new Error('網站題庫已更新，請重新整理並重新選題。');
    const result = await packageLibrary({ ...bank, revisions: [...bank.revisions, ...history.published, ...fresh.published] },
      ids, fresh.index, fresh, catalog);
    await persist({ ...bank, exportedCases: [...new Set([...(bank.exportedCases ?? []), ...result.exported])],
      exportedCaseStates: { ...bank.exportedCaseStates, ...result.states } }, ids.length
      ? '案例發布包已匯出，但尚未正式發布。' : '共用藥品更新包已匯出，但尚未正式發布。');
    download(new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), 'my-pharmacy-case-library.zip');
  }
  return <>
    <section aria-labelledby="library-release-title">
      <h2 id="library-release-title">獨立發布案例與共用藥品</h2>
      <p>選擇要發布的案例，或新增共用藥品。案例題庫發布不需要教師代碼或藥架。</p>
      <label>搜尋待發布案例<input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <p>已選 {selected.length} 題。搜尋清單一次最多顯示 50 筆。</p>
      {rows.slice(0, 50).map((row) => <label key={row.caseId}>
        <input type="checkbox" checked={selected.includes(row.caseId)} onChange={(event) => {
          const checked = event.currentTarget.checked;
          setSelected((previous) => checked ? [...previous, row.caseId] : previous.filter((id) => id !== row.caseId));
        }} />
        {row.question.title}（{row.caseId}）
      </label>)}
      <button disabled={!selected.length} onClick={() => void perform(() => publish(selected))}>檢查並產生案例發布包</button>{' '}
      <button disabled={Boolean(selected.length)} onClick={() => void perform(() => publish([]))}>只匯出共用藥品更新包</button>
    </section>
    <h2>發布教師評量</h2>
    <p>請到<a href="#release">評量管理與組卷</a>，選取評量、檢查答案覆蓋後下載評量發布包。</p>
  </>;
}

function CaseEditor({ bank, publishedIds, dictionary, revision, copy, onCancel, onSave }: {
  bank: Bank; publishedIds: string[]; dictionary: Dictionary; revision?: Revision; copy: boolean;
  onCancel: () => void; onSave: (item: Revision) => void;
}) {
  const question = revision?.question;
  const [kind, setKind] = useState(question?.kind === 'prescription' ? 'RX' : 'OTC');
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '');
    const preview = inspectWorkbook([
      { sheet: sheetNames[0], data: [headers[0], [
        get('id'), kind, get('patient'), get('speech'), get('prompt'), get('explanation'), Number(get('seconds')),
        data.has('personal') ? '是' : '否', get('needs'), get('allergy'), get('pregnancy'), kind === 'OTC' ? Number(get('cap')) : null,
        get('rx'), '', get('title'),
      ]] },
      { sheet: sheetNames[1], data: [headers[1]] },
    ], 'incremental', dictionary, { ...bank, revisions: [] }, { publishedIds, createRevisions: Boolean(revision) });
    const row = preview.next?.revisions[0];
    if (!row) { setError(preview.issues.map(({ field, reason }) => field + ' ' + reason).join('；')); return; }
    if (!revision && bank.revisions.some((item) => item.caseId === row.caseId)) {
      setError('案例 ID 已存在，請使用「建立新修訂」。'); return;
    }
    onSave(row);
  }
  const otc = question?.kind === 'otc' ? question : undefined;
  return <form className="bank-editor" onSubmit={submit}>
    <h2>{revision ? copy ? '建立新修訂' : '編輯草稿' : '新增案例'}</h2>
    <div className="bank-grid">
      <label>案例 ID<input name="id" required readOnly={Boolean(revision)} defaultValue={revision?.caseId} /></label>
      <label>題型<select value={kind} onChange={(event) => setKind(event.target.value)}><option>OTC</option><option>RX</option></select></label>
      <label>案例標題<input name="title" required defaultValue={question?.title} /></label>
      <label>目標秒數<input name="seconds" type="number" min="0.01" step="any" required defaultValue={question?.targetSeconds ?? 60} /></label>
      <label>病患稱呼<input name="patient" defaultValue={revision?.dialogue?.name} /></label>
      <label>病患對話<textarea name="speech" defaultValue={revision?.dialogue?.speech} /></label>
      <label>題目／處方內容<textarea name="prompt" required defaultValue={question?.prompt} /></label>
      <label>教師解析<textarea name="explanation" required defaultValue={question?.explanation} /></label>
      {kind === 'RX' ? <label>RX 正確藥品 ID（半形分號分隔）<input name="rx" required list="bank-medicines"
        defaultValue={question?.kind === 'prescription' ? prescriptionAnswerIds(question).join(';') : ''} /></label> : <>
        <label>OTC 需求 ID（半形分號分隔）<input name="needs" required list="bank-indications" defaultValue={otc?.requiredIndicationIds.join(';')} /></label>
        <label>OTC 過敏分類 ID（半形分號分隔）<input name="allergy" list="bank-classes" defaultValue={otc?.allergyDrugClassIds.join(';')} /></label>
        <label>懷孕狀態<select name="pregnancy" defaultValue={otc?.pregnancy === 'yes' ? '是' : otc?.pregnancy === 'no' ? '否' : '未知'}><option>未知</option><option>否</option><option>是</option></select></label>
        <label>OTC 最大種類數<input name="cap" type="number" min="1" required defaultValue={otc?.maxDistinctMedicines ?? 1} /></label>
      </>}
    </div>
    <datalist id="bank-medicines">{bank.medicines.map((item) => <option key={item.id} value={item.id}>{item.genericName}</option>)}</datalist>
    <datalist id="bank-indications">{dictionary.indications.filter((item) => item.status === 'active').map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</datalist>
    <datalist id="bank-classes">{dictionary.drugClasses.filter((item) => item.status === 'active').map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</datalist>
    <label><input type="checkbox" name="personal" defaultChecked={question?.allowPersonalPractice} /> 可加入學生個人練習題庫（儲存後自動同步；不等於發布教師評量）</label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary">儲存案例</button><button type="button" onClick={onCancel}>取消</button></div>
  </form>;
}

function ImportForm({ bank, history, catalog, persist, perform }: Actions & { catalog: Catalog }) {
  const draft = usableDictionaryDraft(bank, catalog.dictionary);
  const [usePublished, setUsePublished] = useState(false);
  const dictionary = !usePublished && draft ? draft.dictionary : catalog.dictionary;
  const [stamp, setStamp] = useState('');
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ReturnType<typeof inspectWorkbook>>();
  const currentPreview = stamp === bank.updatedAt + '/' + dictionary.version ? preview : undefined;
  return <>
    <p>驗證使用 {dictionary.version} · {dictionary === catalog.dictionary ? '網站已發布字典' : '本機未發布字典草稿'}</p>
    {draft && <label><input type="checkbox" checked={usePublished} onChange={(event) => setUsePublished(event.target.checked)} /> 使用網站已發布字典</label>}
    <label>Excel 工作簿<input type="file" accept=".xlsx" onChange={(event) => { setFile(event.target.files?.[0]); event.currentTarget.value = ''; setPreview(undefined); }} /></label>
    {file && <p>目前選擇 {file.name}</p>}
    <p><a download href={base + 'templates/新增案例模板.xlsx'}>下載兩表案例 Excel</a></p>
    <p>工作簿包含 {sheetNames[0]} 和 {sheetNames[1]}。新增案例時可稍後配置藥架。</p>
    <details>
      <summary>查看目前可用分類 ID</summary>
      <p>適應症：{dictionary.indications.filter(({ status }) => status === 'active')
        .map(({ id, label }) => id + '（' + label + '）').join('、')}</p>
      <p>藥理及過敏分類：{dictionary.drugClasses.filter(({ status }) => status === 'active')
        .map(({ id, label }) => id + '（' + label + '）').join('、')}</p>
    </details>
    <button className="primary" disabled={!file} onClick={() => void perform(async () => {
      if (!file) throw new Error('請先選擇工作簿。');
      const result = inspectWorkbook(await readLimitedWorkbook(file), 'incremental', dictionary, bank, {
        publishedRevisions: history.published, updateExisting: true,
        publishedCodes: [...Object.keys(catalog.index.codes), ...Object.keys(catalog.teaching.codes)],
        publishedVersions: Object.values(catalog.index.codes).map(({ manifest }) => manifest.slice('versions/'.length, -'.json'.length)),
      });
      setStamp(bank.updatedAt + '/' + dictionary.version);
      setPreview(result);
    })}>驗證並預覽</button>
    {currentPreview && <section className="bank-preview">
      <h2>匯入預覽</h2>
      <p>讀取 {currentPreview.count} 題 · 新案例 {currentPreview.newCount} 題 · 同 ID 案例 {currentPreview.existingCount} 題</p>
      <p>重複／衝突 {currentPreview.issues.filter((item) => item.kind === 'duplicate').length} · 藥品引用 {currentPreview.issues.filter((item) => item.kind === 'medicine').length} · 分類 {currentPreview.issues.filter((item) => item.kind === 'taxonomy').length} · 答案 {currentPreview.issues.filter((item) => item.kind === 'answer').length}</p>
      <ul>{currentPreview.previews.map((row) => <li key={row.row}>{row.row} 列 · {row.id} {row.title} · {row.valid ? '案例欄位可讀取' : '需要修正'}</li>)}</ul>
      <ul>{currentPreview.updates.map(({ caseId, action, differences }) => <li key={caseId}>{caseId} · {action}{Boolean(differences?.length) && <details><summary>查看欄位差異</summary><dl>{differences?.map(({ field, from, to }) => <div key={field}><dt>{field}</dt><dd>{from} → {to}</dd></div>)}</dl></details>}</li>)}</ul>
      <p>受影響評量：{currentPreview.affectedAssessments.length ? currentPreview.affectedAssessments.map((item) => `${item.name}（${item.code || item.version}）`).join('、') : '無'}</p>
      {currentPreview.issues.length > 0 && <div className="bank-scroll">
        <table><caption>工作簿錯誤</caption><thead><tr><th>工作表／列</th><th>欄位</th><th>原因</th><th>建議</th></tr></thead>
          <tbody>{currentPreview.issues.map((issue, index) => <tr key={index}><td>{issue.sheet} 第 {issue.row} 列</td>
            <td>{issue.field}</td><td>{issue.reason}</td><td>{issue.fix}</td></tr>)}</tbody>
        </table>
      </div>}
      {currentPreview.issues.some(({ kind }) => kind === 'taxonomy') && <p>
        <a href="#dictionary">前往分類字典管理</a>。回到 Excel 匯入後可直接重新檢查目前的檔案。
      </p>}
      <div className="actions">
        <button onClick={() => setPreview(undefined)}>返回修正 Excel</button>
        <button onClick={() => { setPreview(undefined); setFile(undefined); }}>取消匯入</button>
        <button className="primary" disabled={!currentPreview.next} onClick={() => void perform(async () => {
          if (!currentPreview.next) return;
          await persist(currentPreview.next, `已匯入 ${currentPreview.count} 題。請前往案例題庫或評量管理查看。`);
          setPreview(undefined); setFile(undefined);
        })}>確認匯入</button>
      </div>
    </section>}
  </>;
}

function SlotManagement({ bank, publishedAssessments, persist, perform }: Pick<Actions, 'bank' | 'persist' | 'perform'> & { publishedAssessments: Record<string, string> }) {
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [design, setDesign] = useState<SlotDesign>();
  const [rack, setRack] = useState('OTC-01');
  const [slot, setSlot] = useState(1);
  const [medicine, setMedicine] = useState('');
  const [selectable, setSelectable] = useState(true);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ReturnType<typeof inspectSlotDesignWorkbook>>();
  const allCodes = [...new Set([...(bank.slotDesigns ?? []).map(({ code: item }) => item),
    ...bank.assessments.map(({ code: item }) => item).filter(Boolean), ...Object.keys(publishedAssessments)])].sort();
  useEffect(() => {
    if (!code) { setDesign(undefined); return; }
    const saved = bank.slotDesigns?.find((item) => item.code === code);
    if (saved) { setDesign(saved); return; }
    const legacyDraft = bank.assessments.find((item) => item.code.trim().toUpperCase() === code);
    if (legacyDraft) {
      setDesign({ code, racks: legacyDraft.racks, updatedAt: bank.updatedAt,
        ...(legacyDraft.exportedSignature && { publishedVersion: legacyDraft.version }) });
      return;
    }
    let detached = false;
    void (async () => {
      try {
        const repository = await publicSheetsRepository();
        const published = await repository?.currentSlotDesign(code);
        let fallback: Awaited<ReturnType<NonNullable<typeof repository>['assessment']>> | undefined;
        const manifest = publishedAssessments[code];
        if (!published && repository && manifest) {
          const version = manifest.match(/^versions\/([a-z0-9-]{1,80})\.json$/)?.[1];
          if (version) fallback = await repository.assessment(version);
        }
        if (!detached) setDesign({ code, racks: published?.racks ?? fallback?.edition.pharmacy.racks ?? [],
          updatedAt: published?.publishedAt ?? '', publishedVersion: published?.versionId ?? fallback?.edition.version });
      } catch (error) {
        if (!detached) setDesign({ code, racks: [], updatedAt: '' });
      }
    })();
    return () => { detached = true; };
  }, [code, bank.slotDesigns, publishedAssessments]);
  function startNew() {
    const normalized = newCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new Error('組卷編號需為 6 位英數字，例如 DEMO32。');
    setCode(normalized);
    setNewCode('');
    setDesign({ code: normalized, racks: [], updatedAt: '' });
    setPreview(undefined);
    setFile(undefined);
  }
  async function save(value: SlotDesign, feedback = `組卷編號 ${value.code} 的格位草稿已儲存。`) {
    const next = { ...value, code: value.code.trim().toUpperCase(), updatedAt: new Date().toISOString() };
    await persist({ ...bank, slotDesigns: [...(bank.slotDesigns ?? []).filter((item) => item.code !== next.code), next] }, feedback);
    setDesign(next);
  }
  function addPlacement() {
    if (!design) throw new Error('請先選擇或建立組卷編號。');
    if (!medicine || !Number.isInteger(slot) || slot < 1 || slot > slots.length) throw new Error('請選擇有效格位與藥品。');
    const current = design.racks.find(({ rackId }) => rackId === rack);
    if (current?.placements.some(({ slotIndex }) => slotIndex === slot - 1)) throw new Error('此格位已有藥品，請先移除或改用其他格位。');
    const placements = [...(current?.placements ?? []), { slotIndex: slot - 1, medicineId: medicine, selectable }];
    const next = { ...design, racks: [...design.racks.filter(({ rackId }) => rackId !== rack), { rackId: rack, placements }] };
    void perform(() => save(next));
  }
  function updateRacks(racks: SlotDesign['racks']) {
    if (!design) return;
    void perform(() => save({ ...design, racks }));
  }
  function downloadWorkbook() {
    if (!design) throw new Error('請先建立或選擇組卷編號。');
    const bytes = slotDesignWorkbook(design);
    download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `組卷格位-${design.code}.xlsx`);
  }
  const imported = preview?.code === code ? preview : undefined;
  return <>
    <p>每個 6 位組卷編號只對應一組目前格位。可直接輸入新編號，不必先建立評量草稿；編輯、Excel 匯入或發布都以此編號取代目前配置。已發布評量的歷史版本仍保留原快照。</p>
    <div className="bank-grid">
      <label>選擇組卷編號<select value={code} onChange={(event) => { setCode(event.target.value); setPreview(undefined); }}>
        <option value="">選擇已建立的組卷編號</option>{allCodes.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <label>新增組卷編號<input value={newCode} maxLength={6} placeholder="例如 DEMO32" onChange={(event) => setNewCode(event.target.value.toUpperCase())} /></label>
      <button type="button" onClick={() => void perform(startNew)}>建立／編輯此編號</button>
    </div>
    {design && <>
      <section className="bank-preview"><h2>{design.code} · 格位設計</h2>
        <p>{design.publishedVersion ? `目前已發布版本 ${design.publishedVersion}；再次發布會替換學生端目前使用的格位。` : '尚未發布；儲存只更新教師草稿。'}</p>
        <div className="bank-grid">
          <label>藥架<select value={rack} onChange={(event) => setRack(event.target.value)}>{c05Positions.map(({ id }) => <option key={id}>{id}</option>)}</select></label>
          <label>格位<input type="number" min={1} max={slots.length} value={slot} onChange={(event) => setSlot(Number(event.target.value))} /></label>
          <label>藥品<select value={medicine} onChange={(event) => setMedicine(event.target.value)}><option value="">選擇藥品</option>
            {bank.medicines.map((item) => <option key={item.id} value={item.id}>{item.genericName} · {item.id}</option>)}</select></label>
          <label><input type="checkbox" checked={selectable} onChange={(event) => setSelectable(event.target.checked)} /> 學生可選取</label>
        </div>
        <div className="actions"><button type="button" onClick={() => void perform(addPlacement)}>新增格位並儲存</button>
          <button type="button" onClick={() => void perform(downloadWorkbook)}>下載目前格位 Excel</button>
          <button type="button" className="primary" disabled={!googleSession()} onClick={() => void perform(async () => {
            if (!confirm(`直接發布 ${design.code} 的格位設計？學生端之後以此編號進入時會使用新版格位；歷史評量快照不變。`)) return;
            await save(design, `組卷編號 ${design.code} 的格位草稿已先儲存。`);
            const result = await publishSlotDesign(design, bank);
            const updated = { ...design, publishedVersion: result.versionId, updatedAt: result.publishedAt };
            await persist({ ...bank, slotDesigns: [...(bank.slotDesigns ?? []).filter((item) => item.code !== design.code), updated] },
              `${design.code} 格位已直接發布並完成讀回驗證；目前格位已更新。`);
            setDesign(updated);
          })}>直接發布／覆蓋此編號格位</button></div>
        <label>從 Excel 整組匯入（會取代此編號全部格位）<input type="file" accept=".xlsx" onChange={(event) => { setFile(event.target.files?.[0]); setPreview(undefined); }} /></label>
        <button type="button" disabled={!file} onClick={() => void perform(async () => {
          if (!file) return;
          setPreview(inspectSlotDesignWorkbook(await readLimitedWorkbook(file), design.code, bank));
        })}>預覽 Excel 格位</button>
        {imported && <section className="bank-preview"><h3>Excel 匯入預覽 · {imported.code}</h3>
          {imported.issues.length ? <ul role="alert">{imported.issues.map((item) => <li key={item}>{item}</li>)}</ul> : <>
            <p>將載入 {imported.racks?.reduce((sum, item) => sum + item.placements.length, 0)} 個格位，並取代目前整組配置。</p>
            <button type="button" className="primary" onClick={() => void perform(async () => {
              if (!imported.racks) return;
              const next = { ...design, racks: imported.racks };
              await save(next, `${design.code} 的 Excel 格位已套用並儲存。原配置已由此工作簿完整取代。`);
              setPreview(undefined); setFile(undefined);
            })}>套用並儲存整組格位</button>
          </>}</section>}
      </section>
      <ul>{design.racks.flatMap(({ rackId, placements }) => placements.map(({ slotIndex, medicineId, selectable }) => <li key={rackId + slotIndex}>
        {rackId} 第 {slotIndex + 1} 格 · {medicineId} · {selectable ? '可選' : '不可選'}{' '}
        <button type="button" onClick={() => updateRacks(design.racks.map((row) => row.rackId === rackId
          ? { ...row, placements: row.placements.filter((item) => item.slotIndex !== slotIndex) } : row))}>移除並儲存</button>
      </li>))}</ul>
    </>}
  </>;
}

function ReleaseForm({ bank, history, catalog, persist, perform }: Actions & { catalog: Catalog }) {
  const [index, setIndex] = useState(-1);
  const [draft, setDraft] = useState(() => ({ ...emptyAssessment(), name: '新教師評量', version: 'assessment-' + crypto.randomUUID() }));
  const [checked, setChecked] = useState('');
  const [diagnostics, setDiagnostics] = useState<{ ok: number; errors: string[] }>();
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const [publicDetails, setPublicDetails] = useState('');
  const [published, setPublished] = useState<{ code: string; version: string; url: string }>();
  const publishedKeys = new Set(history.published.map(revisionKey));
  const revisions = [...bank.revisions.filter((item) => !publishedKeys.has(revisionKey(item))), ...history.published];
  const releaseBank = { ...bank, revisions };
  const savedSlotDesign = bank.slotDesigns?.find(({ code }) => code === draft.code.trim().toUpperCase());
  const effectiveDraft = savedSlotDesign ? { ...draft, racks: savedSlotDesign.racks } : draft;
  const localDictionary = usableDictionaryDraft(bank, catalog.dictionary)?.dictionary;
  const latestById = latestCases(revisions);
  const ids = assessmentCaseIds(draft);
  const candidates = [...latestById.values()].filter((item) => caseEnabled(bank, item) &&
    (catalog.dictionaries.has(item.taxonomyVersion) || localDictionary?.version === item.taxonomyVersion) &&
    (!kind || item.question.kind === kind) && (item.caseId + ' ' + item.question.title).toLowerCase().includes(filter.toLowerCase()));
  const signature = JSON.stringify([draft.name, draft.code, draft.version, effectiveDraft.racks, draft.active, draft.schedule,
    ids.map((id) => [id, latestById.get(id), latestById.get(id) && caseEnabled(bank, latestById.get(id)!)]), bank.medicines, bank.brands,
    bank.dictionaryDraft, catalog.dictionary.version]);
  function change(value: Assessment) { setDraft(value); setChecked(''); setDiagnostics(undefined); }
  const rowFor = (id: string) => latestById.get(id);
  function diagnose() {
    const snapshot = { source: 'teacher' as const, layoutVersion: 'c05' as const, medicines: bank.medicines, racks: effectiveDraft.racks };
    const stock = availableInventory(snapshot);
    const errors: string[] = [];
    let ok = 0;
    for (const id of ids) {
      const row = rowFor(id);
      if (!row || !caseEnabled(bank, row)) { errors.push(id + ' 缺少案例或已停用，請重新選題。'); continue; }
      const result = evaluateFeasibility(row.question, snapshot);
      const incomplete = incompleteScoringMedicineIds(row.question, stock);
      if (result.status === 'solvable' && !incomplete.length) ok++;
      else {
        const related = result.status === 'unsolvable' ? result.missingMedicineIds : result.status === 'indeterminate' ? result.medicineIds : incomplete;
        errors.push(id + ' 缺少完整可選作答組合' + (related?.length ? ' · 相關藥品 ' + related.join('、') : '') +
          '。請核對可選格位、處方與安全分類。');
      }
    }
    setDiagnostics({ ok, errors });
  }
  function releaseDictionary(latest: Catalog) {
    const version = rowFor(ids[0])?.taxonomyVersion ?? latest.dictionary.version;
    const published = latest.dictionaries.get(version);
    if (published) return published;
    const local = usableDictionaryDraft(bank, latest.dictionary)?.dictionary;
    if (local?.version === version) return local;
    throw new Error('選題所用的字典未發布或草稿已過時。');
  }
  async function save(value = draft, extra?: Bank) {
    if (!draft.name.trim()) throw new Error('請先填寫評量名稱。');
    if (bank.assessments.some((item, i) => i !== index &&
      (item.code.trim().toUpperCase() && item.code.trim().toUpperCase() === draft.code.trim().toUpperCase() ||
      item.version.trim() && item.version.trim() === draft.version.trim()))) throw new Error('此代碼或版本已有本機評量草稿。');
    const slotDesign = bank.slotDesigns?.find(({ code }) => code === value.code.trim().toUpperCase());
    const savedValue = slotDesign ? { ...value, racks: slotDesign.racks } : value;
    const next = index >= 0 ? bank.assessments.map((item, i) => i === index ? savedValue : item) : [...bank.assessments, savedValue];
    await persist({ ...(extra ?? bank), assessments: next }, '評量草稿已儲存。');
    setDraft(savedValue);
    if (index < 0) setIndex(next.length - 1);
  }
  return <>
    <h2>已發布評量</h2>
    <ul className="bank-list">{Object.entries(catalog.index.codes).map(([code, entry]) => <li key={code}>
      <button onClick={() => void perform(async () => {
        const repository = await publicSheetsRepository();
        const release = validateTeacherPublication(repository
          ? await repository.assessment(entry.manifest.slice('versions/'.length, -'.json'.length))
          : await readPublic('simulation/' + entry.manifest), entry.manifest);
        setPublicDetails(code + ' · ' + release.edition.version + ' · ' + release.edition.cases.map(({ title }) => title).join('、'));
      })}>{code} · {entry.active ? '啟用' : '停用'}</button>
    </li>)}</ul>
    {publicDetails && <p role="status">{publicDetails}</p>}
    <h2>新評量與{googleSession() ? '雲端草稿' : '本機草稿'}</h2>
    <div className="actions">
      <button onClick={() => { setIndex(-1); change({ ...emptyAssessment(), name: '新教師評量', version: 'assessment-' + crypto.randomUUID() }); }}>新增空白評量</button>
      {bank.assessments.map((item, i) => <button key={i} onClick={() => { setIndex(i); change(item); }}>{item.name} {item.code} · {assessmentCaseIds(item).length} 題</button>)}
    </div>
    <div className="bank-grid">
      <label>評量名稱<input value={draft.name} onChange={(event) => change({ ...draft, name: event.target.value })} /></label>
      <label>教師代碼<input value={draft.code} maxLength={6} onChange={(event) => change({ ...draft, code: event.target.value })} /></label>
      <label>教師版本 ID<input value={draft.version} onChange={(event) => change({ ...draft, version: event.target.value })} /></label>
      <label><input type="checkbox" checked={draft.active} onChange={(event) => change({ ...draft, active: event.target.checked })} /> 發布後啟用代碼</label>
      <label>出題方式<select value={draft.schedule?.kind ?? 'fixed'} onChange={(event) => change({ ...draft,
        schedule: event.target.value === 'pool' ? { kind: 'pool', counts: { otc: 1, prescription: 1 } } : { kind: 'fixed' } })}>
        <option value="fixed">固定題序</option><option value="pool">題庫抽題</option></select></label>
      {draft.schedule?.kind === 'pool' && <><label>抽 OTC 題數<input type="number" min={0} value={draft.schedule.counts.otc}
        onChange={(event) => change({ ...draft, schedule: { kind: 'pool', counts: { ...(draft.schedule?.kind === 'pool' ? draft.schedule.counts : { otc: 0, prescription: 0 }), otc: Number(event.target.value) } } })} /></label>
        <label>抽 RX 題數<input type="number" min={0} value={draft.schedule.counts.prescription}
          onChange={(event) => change({ ...draft, schedule: { kind: 'pool', counts: { ...(draft.schedule?.kind === 'pool' ? draft.schedule.counts : { otc: 0, prescription: 0 }), prescription: Number(event.target.value) } } })} /></label></>}
    </div>
    <p>{Object.hasOwn(catalog.index.codes, draft.code.toUpperCase()) ? '此代碼已正式發布，請用新代碼建立另一份評量。' :
      draft.exportedSignature === signature ? (googleSession() ? '此草稿內容已發布' : '發布包已匯出，但尚未正式發布') :
      draft.verifiedSignature && draft.verifiedSignature !== signature ? '案例或配置已更新，需要重新驗證'
      : draft.exportedSignature ? '有尚未發布的修改' : '本機草稿'}</p>
    <h3>選題與題序</h3>
    <div className="bank-grid"><label>搜尋選題<input value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
      <label>篩選題型<select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="">全部</option><option value="otc">OTC</option><option value="prescription">RX</option>
      </select></label></div>
    <p>已選 {ids.length} 題。搜尋結果一次最多顯示 50 筆。</p>
    <button onClick={() => change({ ...draft, selectedCaseIds: [] })}>全部取消</button>
    {candidates.slice(0, 50).map((row) => <label key={row.caseId}>
      <input type="checkbox" checked={ids.includes(row.caseId)} onChange={(event) => change({
        ...draft, selectedCaseIds: event.target.checked ? [...ids, row.caseId] : ids.filter((item) => item !== row.caseId),
      })} /> {row.question.title}（{row.caseId}）
    </label>)}
    <ol>{ids.map((id, i) => {
      function move(step: number) {
        const selectedCaseIds = [...ids];
        [selectedCaseIds[i], selectedCaseIds[i + step]] = [selectedCaseIds[i + step], selectedCaseIds[i]];
        change({ ...draft, selectedCaseIds });
      }
      const row = rowFor(id);
      return <li key={id + '/' + i}>{row?.question.title ?? id}
        {(!row || !caseEnabled(bank, row) || ids.indexOf(id) !== i) && ' · 請修正此案例引用'}{' '}
        <button disabled={i === 0} onClick={() => move(-1)}>上移</button>{' '}
        <button disabled={i === ids.length - 1} onClick={() => move(1)}>下移</button>{' '}
        <button onClick={() => change({ ...draft, selectedCaseIds: ids.filter((_, index) => i !== index) })}>移除案例</button>
      </li>;
    })}</ol>
    <h3>套用組卷格位</h3>
    <p>組卷編號 <strong>{draft.code || '尚未輸入'}</strong> · 已套用 {effectiveDraft.racks.reduce((sum, item) => sum + item.placements.length, 0)} 個格位。
      格位只能在<a href="#slots">組卷格位</a>頁編輯。</p>
    {!effectiveDraft.racks.some(({ placements }) => placements.length) && <p role="alert">尚未建立此組卷編號的格位設定。請到「組卷格位」新增或匯入後直接發布；未完成前無法通過組卷檢查。</p>}
    <ul>{effectiveDraft.racks.map(({ rackId, placements }) => <li key={rackId}>{rackId}：{placements.length} 格（可選 {placements.filter(({ selectable }) => selectable).length} 格）</li>)}</ul>
    <div className="actions">
      <button onClick={() => void perform(() => save())}>儲存評量草稿</button>
      <button onClick={() => void perform(async () => {
        diagnose();
        const latest = await loadBankCatalog();
        const result = prepareAssessment(releaseBank, effectiveDraft, releaseDictionary(latest), latest);
        await save({ ...draft, selectedCaseIds: ids, verifiedSignature: signature });
        setChecked(`驗證通過 · ${result.revisions.length} 題 · ${result.version}`);
      })}>檢查評量</button>
      <button className="primary" onClick={() => void perform(async () => {
        const latest = await loadBankCatalog();
        diagnose();
        const dictionary = releaseDictionary(latest);
        const result = prepareAssessment(releaseBank, effectiveDraft, dictionary, latest);
        const session = googleSession();
        if (session) {
          const publication = await publishPreparedAssessment(result, session.email);
          const url = new URL(import.meta.env.BASE_URL, location.origin);
          url.searchParams.set('assessment', publication.code);
          await save({ ...draft, selectedCaseIds: ids, verifiedSignature: signature, exportedSignature: signature },
            { ...bank, exportedCases: [...new Set([...(bank.exportedCases ?? []), ...result.revisions.map(revisionKey)])] });
          setPublished({ code: publication.code, version: publication.versionId, url: url.href });
          setChecked('發布成功。公開資料讀回驗證完成後才啟用代碼；不需要 GitHub PR。');
          return;
        }
        const bytes = await packageAssessment(releaseBank, draft, dictionary, latest);
        await save({ ...draft, selectedCaseIds: ids, verifiedSignature: signature, exportedSignature: signature },
          { ...bank, exportedCases: [...new Set([...(bank.exportedCases ?? []), ...result.revisions.map(revisionKey)])] });
        download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), 'my-pharmacy-' + draft.code + '-review.zip');
        setChecked('發布包已匯出。交給維護者審閱與發布。');
      })}>{googleSession() ? '檢查並發布到 Google Sheets' : '檢查並匯出（本機相容測試）'}</button>
    </div>
    {diagnostics && <section className="bank-preview"><p>已選 {ids.length} 題 · 可作答 {diagnostics.ok} 題 · 無法作答 {diagnostics.errors.length} 題</p>
      <ul>{diagnostics.errors.map((issue, i) => <li key={i}>{issue}</li>)}</ul></section>}
    {checked && <p role="status" className="bank-feedback">{checked}</p>}
    {published && <section className="bank-preview" aria-label="發布分享資訊"><h3>發布完成</h3>
      <p>代碼 <strong>{published.code}</strong> · 版本 {published.version}</p>
      <p><a href={published.url}>學生直接連結（已自動帶入代碼）</a></p>
      <img width="180" height="180" alt={`評量 ${published.code} 的 QR code`}
        src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(published.url)}`} />
      <p><small>QR 只編碼公開學生連結，不含 OAuth token、教師 email 或私人試算表 ID。</small></p>
    </section>}
  </>;
}

function CloudPublicationOverview() {
  return <section><h2>Google Sheets 發布</h2>
    <p>案例、藥品與分類草稿已儲存在私人主資料庫；勾選個人練習的啟用案例會在儲存後自動同步至學生練習題庫，不必先組卷。教師評量仍請到<a href="#release">評量管理與組卷</a>檢查並發布；每份評量會固定案例修訂、藥品、分類與教師藥局快照。</p>
    <p>發布會直接寫入公開發布資料庫並在讀回驗證後啟用代碼，不需要下載 ZIP、套用腳本或建立 GitHub PR。</p>
  </section>;
}
