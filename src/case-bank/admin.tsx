import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { c05Positions } from '../c05';
import { download } from '../download';
import { slots } from '../model';
import { validateTeacherPublication } from '../simulation/teacher-publication';
import { prescriptionAnswerIds, caseTeaching, allowsPractice, practiceModes, practiceModeLabels, difficultyLevels, diseaseTopics, type PracticeMode, type AssessmentMode } from '../simulation/model';
import { SimulationValidationError } from '../simulation/validation';
import { loadBankCatalog, loadPublishedHistory, loadLibrary, readLibraryRevision, readPublic } from './catalog';
import { blankBank, revisionKey, usableDictionaryDraft, validateBackup, type Assessment, type Bank, type Dictionary, type Revision, type SlotDesign } from './model';
import { packageAssessment, prepareAssessment } from './publication';
import { readBank, saveBank } from './storage';
import { headers, inspectWorkbook, sheetNames, teachingHeaders } from './workbook';
import { DictionaryAdmin, readLimitedWorkbook } from './dictionary-admin';
import { applyCaseUpdate, assessmentCaseIds, caseEnabled, latestCases, migrateBank, setCasePracticeModes } from './latest';
import { mergeLibraryMedicines, packageLibrary } from './library';
import { inspectSlotDesignWorkbook, slotDesignWorkbook } from './placements';
import { evaluateFeasibility, incompleteScoringMedicineIds, availableInventory } from '../simulation/engine';
import './style.css';
import { googleSession } from '../google/session';
import { publishPreparedAssessment } from '../google/google-publication-store';
import { publicSheetsRepository } from '../google/published';
import { PrivateBankSavedPracticeSyncError } from '../google/private-bank';
import { MedicineCatalogAdmin } from './medicine-admin';
import { ReferenceRepairAdmin } from './reference-repair-admin';
import OtcReviewAdmin from './otc-review-admin';
import { missingMedicineReferences, validateBankForReferenceRepair } from './reference-repair';
import { publishSlotDesign } from '../google/slot-design-publication';

export type BankTab = 'catalog' | 'cases' | 'slots' | 'assessments';
type Catalog = Awaited<ReturnType<typeof loadBankCatalog>>;
type History = Awaited<ReturnType<typeof loadPublishedHistory>>;
const base = import.meta.env.BASE_URL;
const emptyHistory: History = { published: [], usage: new Map() };
const emptyAssessment = (): Assessment => ({ name: '', entryMode: 'teacher-assessment', code: '', version: '', selected: [], selectedCaseIds: [], racks: [], active: true, schedule: { kind: 'fixed' } });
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
  const [workingSlotDesign, setWorkingSlotDesign] = useState<SlotDesign>();
  const publishedAssessments = useMemo(() => Object.fromEntries(Object.entries(catalog?.index.codes ?? {})
    .map(([code, entry]) => [code, entry.manifest])), [catalog]);
  const repairRequired = catalog && missingMedicineReferences(state, catalog.dictionaries).length > 0;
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
      const needsRepair = missingMedicineReferences(merged, loaded.dictionaries).length > 0;
      const verified = merged.updatedAt ? needsRepair
        ? validateBankForReferenceRepair(merged, loaded.dictionary, published, loaded.dictionaries)
        : validateBackup(merged, loaded.dictionary, published, loaded.dictionaries) : merged;
      let migrated = migrateBank(verified, published);
      if (stored.updatedAt && stored.caseBankPhase !== 2 && !conflict && !needsRepair && !detached) {
        migrated = { ...migrated, updatedAt: new Date(Math.max(Date.now(), Date.parse(stored.updatedAt) + 1)).toISOString() };
        try { await saveBank(migrated, stored.updatedAt); }
        catch (failure) {
          if (!(failure instanceof PrivateBankSavedPracticeSyncError)) throw failure;
          conflict = message(failure); // migration persisted; keep the recovery/retry UI available
        }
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
    <p>{tab === 'slots' || tab === 'assessments'
      ? '格位與評量組卷只在目前頁面暫存；發布成功後代碼才會對學生生效。'
      : googleSession() ? '案例、藥品與字典草稿同步至團隊私人 Google 試算表；每次儲存都會檢查雲端版本，避免靜默覆寫。'
      : '本機原型模式：未發布的資料只供 IndexedDB 遷移測試，不是團隊權威草稿。'}</p>
    <p>最後更新 {date(state.updatedAt)}{catalog && ' · 分類字典 ' + catalog.dictionary.version}</p>
    <p><a href={base + 'CASE_BANK_GUIDE.html'}>開啟題庫操作手冊</a> · <a href={base + 'CASE_BANK_GUIDE.pdf'}>PDF</a></p>
    {loading && <p role="status">正在讀取題庫…</p>}
    {catalog && <>
      <fieldset className="bank-panel" disabled={busy}>
        <legend>{tab === 'catalog' ? '共用主資料' : tab === 'cases' ? '案例、修訂與匯入' : tab === 'slots' ? '依組卷編號維護格位' : '選題、檢查與發布'}</legend>
        {effective && (repairRequired || tab === 'cases' || tab === 'catalog') && <ReferenceRepairAdmin bank={state}
          dictionary={effective} official={catalog.dictionary} dictionaries={catalog.dictionaries} perform={perform}
          onCatalogUpdated={(next) => {
            const verified = validateBankForReferenceRepair(state, next.dictionary, history.published, next.dictionaries);
            setState(verified); setCatalog(next);
          }}
          onRepair={async (next) => {
            const verified = validateBackup(next, catalog.dictionary, history.published, catalog.dictionaries);
            await persist(verified, '藥品分類已修正並儲存。');
          }} />}
        {!repairRequired && tab === 'catalog' && effective && <><MedicineCatalogAdmin bank={state} dictionary={effective} perform={perform} persist={persist} />
          <DictionaryAdmin bank={state} catalog={catalog} perform={perform} persist={persist} onPublished={(next) => setCatalog(next)} /></>}
        {!repairRequired && tab === 'cases' && effective && library && <><CaseList library={library} bank={state} history={history} dictionary={effective} perform={perform} persist={persist} />
          <details className="bank-preview" open={location.hash === '#import'}><summary>Excel 批次匯入案例與共用藥品</summary>
            <ImportForm bank={state} catalog={catalog} history={history} perform={perform} persist={persist} /></details>
          {!googleSession() && <details className="bank-preview" open={location.hash === '#publish'}><summary>舊案例庫發布包相容流程</summary>
            <LibraryRelease bank={state} library={library} history={history} perform={perform} persist={persist} /></details>}</>}
        {!repairRequired && tab === 'slots' && catalog && <SlotManagement bank={state}
          publishedAssessments={publishedAssessments} perform={perform} onDesignChange={setWorkingSlotDesign} />}
        {!repairRequired && tab === 'assessments' && <><ReleaseForm bank={state} catalog={catalog} history={history} perform={perform} persist={persist} workingSlotDesign={workingSlotDesign} />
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

function CaseClassificationFilters({ rows, mode, setMode, showMode = true, topic, setTopic, difficulty, setDifficulty, material, setMaterial }: {
  rows: readonly Revision[]; mode: string; setMode: (value: string) => void; showMode?: boolean;
  topic: string; setTopic: (value: string) => void; difficulty: string; setDifficulty: (value: string) => void;
  material: string; setMaterial: (value: string) => void;
}) {
  const topics = [...new Set([...diseaseTopics, ...rows.map(({ question }) => caseTeaching(question).diseaseTopic).filter(Boolean)])];
  const codes = [...new Set(rows.flatMap(({ question }) => caseTeaching(question).teachingCodes))].sort();
  return <div className="bank-grid">
    {showMode && <label>案例用途<select value={mode} onChange={(e) => setMode(e.target.value)}>
      <option value="">全部用途</option>{practiceModes.map((item) => <option key={item} value={item}>{practiceModeLabels[item]}</option>)}
      <option value="none">尚未開放用途</option></select></label>}
    <label>疾病主題<select value={topic} onChange={(e) => setTopic(e.target.value)}>
      <option value="">全部主題</option><option value="none">未分類</option>{topics.map((item) => <option key={item}>{item}</option>)}</select></label>
    <label>難易度<select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
      <option value="">全部難易度</option><option value="none">未設定</option>{difficultyLevels.map((item) => <option key={item}>{item}</option>)}</select></label>
    <label>教材關聯<select value={material} onChange={(e) => setMaterial(e.target.value)}>
      <option value="">全部教材</option><option value="none">未關聯</option>{codes.map((item) => <option key={item}>{item}</option>)}</select></label>
  </div>;
}
function matchesClassification(row: Revision, mode: string, topic: string, difficulty: string, material: string) {
  const meta = caseTeaching(row.question);
  return (!mode || (mode === 'none' ? !meta.modes.length : meta.modes.includes(mode as PracticeMode))) &&
    (!topic || (topic === 'none' ? !meta.diseaseTopic : meta.diseaseTopic === topic)) &&
    (!difficulty || (difficulty === 'none' ? !meta.difficulty : meta.difficulty === difficulty)) &&
    (!material || (material === 'none' ? !meta.teachingCodes.length : meta.teachingCodes.includes(material)));
}
function classificationSummary(row: Revision) {
  const meta = caseTeaching(row.question);
  return [meta.modes.map((mode) => practiceModeLabels[mode]).join('、') || '尚未開放用途',
    meta.diseaseTopic || '未分類', meta.difficulty || '未設定難易度', meta.teachingCodes.join('、') || '未關聯教材'].join(' · ');
}

function CaseList({ bank, history, dictionary, library, persist, perform }: Actions & {
  dictionary: Dictionary; library: Awaited<ReturnType<typeof loadLibrary>>;
}) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('');
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [material, setMaterial] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState('');
  const [archive, setArchive] = useState<Revision[]>([]);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<{ row?: Revision; copy: boolean }>();
  const [batchIds, setBatchIds] = useState('');
  const [batchModes, setBatchModes] = useState<PracticeMode[]>(['teacher-assessment']);
  const records = [...new Map([...bank.revisions, ...history.published].map((item) => [revisionKey(item), item])).values()];
  const latest = latestCases(records);
  const shown = [...latest.values()].filter((item) => (item.caseId + ' ' + item.question.title).toLowerCase().includes(query.toLowerCase()) &&
    (!kind || item.question.kind === kind) && (!status || caseEnabled(bank, item) === (status === 'active')) &&
    matchesClassification(item, mode, topic, difficulty, material));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(shown.length / 30) - 1));
  const ids = [...new Set(batchIds.split(/[\s,;、，；]+/).filter(Boolean))];
  const missingIds = ids.filter((id) => !latest.has(id));
  const counts = practiceModes.map((item) => [item, [...latest.values()].filter((row) =>
    caseEnabled(bank, row) && allowsPractice(row.question, item)).length] as const);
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
    <CaseClassificationFilters rows={[...latest.values()]} mode={mode} setMode={(v) => { setMode(v); setPage(0); }}
      topic={topic} setTopic={(v) => { setTopic(v); setPage(0); }} difficulty={difficulty} setDifficulty={(v) => { setDifficulty(v); setPage(0); }}
      material={material} setMaterial={(v) => { setMaterial(v); setPage(0); }} />
    <p>啟用中案例：{counts.map(([item, count]) => `${practiceModeLabels[item]} ${count} 題`).join(' · ')}（可複選，數量可能重疊）</p>
    <details className="bank-preview"><summary>批次設定案例用途</summary>
      <label>案例 ID（逗號、分號或換行分隔）<textarea value={batchIds} onChange={(event) => setBatchIds(event.target.value)}
        placeholder="例如 OTC001, OTC002" /></label>
      <fieldset><legend>指定用途（取代原本用途）</legend>{practiceModes.map((item) =>
        <label key={item}><input type="checkbox" checked={batchModes.includes(item)} onChange={(event) =>
          setBatchModes((old) => event.target.checked ? [...old, item] : old.filter((mode) => mode !== item))} /> {practiceModeLabels[item]}</label>)}</fieldset>
      {missingIds.length > 0 && <p role="alert">找不到案例：{missingIds.join('、')}</p>}
      {ids.filter((id) => latest.has(id)).length > 0 && <ul>{ids.flatMap((id) => {
        const row = latest.get(id);
        return row ? [<li key={id}>{id} · {row.question.title} · 原用途：{caseTeaching(row.question).modes.map((mode) =>
          practiceModeLabels[mode]).join('、') || '無'}</li>] : [];
      })}</ul>}
      <p>只修改用途；答案、評分、原分類版本與歷史已發布考卷維持不變。</p>
      <button disabled={!ids.length || missingIds.length > 0} onClick={() => {
        if (!confirm(`確認將 ${ids.length} 題的用途改為：${batchModes.map((mode) => practiceModeLabels[mode]).join('、') || '無'}？`)) return;
        void perform(async () => {
          const next = setCasePracticeModes(bank, history.published, ids, batchModes, new Date().toISOString());
          await persist(next, '案例用途已儲存；' + (googleSession() ? '個人練習題庫已同步。' : '本機草稿已更新。'));
        });
      }}>確認批次儲存用途</button>
    </details>
    <button className="primary" onClick={() => setEditor({ copy: false })}>新增案例</button>
    <details className="bank-preview" open={location.hash === '#otc-review'}><summary>匯入既有疾病主題案例（個人隨機練習）</summary>
      <OtcReviewAdmin bank={bank} dictionary={dictionary} published={history.published} onImport={(row) => void perform(async () => {
        const next = { ...bank, revisions: [...bank.revisions, row] };
        await persist(next, '疾病主題案例已儲存至共用題庫' + (googleSession() ? '，個人練習題庫已同步。' : '。'));
      })} />
    </details>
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
          <p>{classificationSummary(item)}</p>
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
    [...(question.reviewedAnswerMedicineIds ?? question.requiredIndicationIds), '過敏：' + question.allergyDrugClassIds.join('、'),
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
        {row.question.title}（{row.caseId}） · {classificationSummary(row)}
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
  const metadata = question ? caseTeaching(question) : { modes: ['personal-assessment', 'teacher-assessment'], diseaseTopic: '', difficulty: '', teachingCodes: [] };
  const [kind, setKind] = useState(question?.kind === 'prescription' ? 'RX' : 'OTC');
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) ?? '');
    if (revision && question?.kind === 'otc' && question.reviewedAnswerMedicineIds) {
      const answers = [...new Set(get('reviewedAnswers').split(/[;\s,、]+/).filter(Boolean))];
      if (!answers.length || answers.some((id) => !bank.medicines.some((medicine) => medicine.id === id && medicine.drugClassId &&
        medicine.indicationIds !== undefined && medicine.pregnancyStatus))) { setError('請選擇資料完整的共用藥品 ID。'); return; }
      const codes = [...new Set(get('teachingCodes').toUpperCase().split(';').map((item) => item.trim()).filter(Boolean))];
      if (codes.some((item) => !/^[A-Z0-9]{6}$/.test(item))) { setError('教材代碼須為六位英數。'); return; }
      if (!confirm('確認已核對單品答案與解析？此變更將影響未來個人練習。')) return;
      const now = new Date().toISOString();
      const updated = { ...question, title: get('title').trim(), prompt: get('prompt').trim(), explanation: get('explanation').trim(),
        targetSeconds: Number(get('seconds')), pregnancy: get('reviewPregnancy') as 'yes' | 'no' | 'unknown', reviewedAnswerMedicineIds: answers, allowPersonalPractice: data.has('personal'),
        teaching: { modes: data.has('personal') ? ['random-practice' as const] : [], diseaseTopic: get('diseaseTopic').trim(),
          difficulty: get('difficulty') as '' | typeof difficultyLevels[number], teachingCodes: codes } };
      if (!updated.title || !updated.prompt || !updated.explanation || !Number.isFinite(updated.targetSeconds) || updated.targetSeconds <= 0) {
        setError('請填寫完整標題、題目、解析與目標時間。'); return;
      }
      const patient = get('patient').trim(), speech = get('speech').trim();
      if (Boolean(patient) !== Boolean(speech)) { setError('病人稱呼與對話須同時填寫。'); return; }
      onSave({ ...revision, question: updated, ...(patient && speech ? { dialogue: { name: patient, speech } } : { dialogue: undefined }),
        stage: 'draft', revisionId: crypto.randomUUID(), createdAt: now, updatedAt: now });
      return;
    }
    const preview = inspectWorkbook([
      { sheet: sheetNames[0], data: [[...headers[0], ...teachingHeaders], [
        get('id'), kind, get('patient'), get('speech'), get('prompt'), get('explanation'), Number(get('seconds')),
        data.has('personal') ? '是' : '否', get('needs'), get('allergy'), get('pregnancy'), kind === 'OTC' ? Number(get('cap')) : null,
        get('rx'), '', get('title'),
        [ ...(data.has('personal') ? ['random-practice'] : []), ...data.getAll('examMode').map(String)].join(';') || '無',
        get('diseaseTopic'), get('difficulty'), get('teachingCodes'),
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
  const reviewedCase = Boolean(otc?.reviewedAnswerMedicineIds);
  return <form className="bank-editor" onSubmit={submit}>
    <h2>{revision ? copy ? '建立新修訂' : '編輯草稿' : '新增案例'}</h2>
    <div className="bank-grid">
      <label>案例 ID<input name="id" required readOnly={Boolean(revision)} defaultValue={revision?.caseId} /></label>
      <label>題型<select value={kind} disabled={reviewedCase} onChange={(event) => setKind(event.target.value)}><option>OTC</option><option>RX</option></select></label>
      <label>案例標題<input name="title" required defaultValue={question?.title} /></label>
      <label>目標秒數<input name="seconds" type="number" min="0.01" step="any" required defaultValue={question?.targetSeconds ?? 60} /></label>
      <label>病人稱呼<input name="patient" defaultValue={revision?.dialogue?.name} /></label>
      <label>病人對話<textarea name="speech" defaultValue={revision?.dialogue?.speech} /></label>
      <label>題目／處方內容<textarea name="prompt" required defaultValue={question?.prompt} /></label>
      <label>教師解析<textarea name="explanation" required defaultValue={question?.explanation} /><small>建議包含選藥理由、安全性、衛教及依據。文獻另起一行：參考文獻：文獻名稱 | https://網址（學生詳解自動顯示連結）。</small></label>
      {reviewedCase ? <label>單品可接受答案 ID（半形分號分隔）<input name="reviewedAnswers" required list="bank-medicines" defaultValue={otc?.reviewedAnswerMedicineIds?.join(';')} /></label> : kind === 'RX' ? <label>RX 正確藥品 ID（半形分號分隔）<input name="rx" required list="bank-medicines"
        defaultValue={question?.kind === 'prescription' ? prescriptionAnswerIds(question).join(';') : ''} /></label> : <>
        <label>OTC 需求 ID（半形分號分隔）<input name="needs" required list="bank-indications" defaultValue={otc?.requiredIndicationIds.join(';')} /></label>
        <label>OTC 過敏分類 ID（半形分號分隔）<input name="allergy" list="bank-classes" defaultValue={otc?.allergyDrugClassIds.join(';')} /></label>
        <label>懷孕狀態<select name="pregnancy" defaultValue={otc?.pregnancy === 'yes' ? '是' : otc?.pregnancy === 'no' ? '否' : '未知'}><option>未知</option><option>否</option><option>是</option></select></label>
        <label>OTC 最大種類數<input name="cap" type="number" min="1" required defaultValue={otc?.maxDistinctMedicines ?? 1} /></label>
      </>}
      {reviewedCase && <label>懷孕狀態<select name="reviewPregnancy" defaultValue={otc?.pregnancy}><option value="unknown">未知</option><option value="no">否</option><option value="yes">是</option></select></label>}
    </div>
    <datalist id="bank-medicines">{bank.medicines.map((item) => <option key={item.id} value={item.id}>{item.genericName}</option>)}</datalist>
    <datalist id="bank-indications">{dictionary.indications.filter((item) => item.status === 'active').map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</datalist>
    <datalist id="bank-classes">{dictionary.drugClasses.filter((item) => item.status === 'active').map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</datalist>
    <fieldset><legend>案例用途（可複選）</legend>
      <label><input type="checkbox" name="personal" defaultChecked={metadata.modes.includes('random-practice')} /> 可加入學生個人練習題庫（儲存後自動同步；不等於發布教師評量）</label>
      {!reviewedCase && (['personal-assessment', 'teacher-assessment'] as const).map((mode) =>
        <label key={mode}><input type="checkbox" name="examMode" value={mode} defaultChecked={metadata.modes.includes(mode)} /> {practiceModeLabels[mode]}</label>)}
    </fieldset>
    <div className="bank-grid">
      <label>疾病主題<input name="diseaseTopic" list="case-topic-options" maxLength={100} defaultValue={metadata.diseaseTopic} /></label>
      <datalist id="case-topic-options">{[...new Set([...diseaseTopics, ...bank.revisions.map(({ question }) => caseTeaching(question).diseaseTopic).filter(Boolean)])].map((topic) => <option key={topic}>{topic}</option>)}</datalist>
      <label>難易度<select name="difficulty" defaultValue={metadata.difficulty}><option value="">未設定</option>{difficultyLevels.map((level) => <option key={level}>{level}</option>)}</select></label>
      <label>教材關聯（代碼以半形分號分隔）<input name="teachingCodes" placeholder="AR2026;CC2026" defaultValue={metadata.teachingCodes.join(';')} /></label>
    </div>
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
    <p>工作簿包含 {sheetNames[0]} 和 {sheetNames[1]}。新增案例時可稍後配置藥架。新版新增用途、疾病主題、難易度及教材關聯；舊版仍可匯入。教材關聯與用途多值使用半形分號分隔。</p>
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

function SlotManagement({ bank, publishedAssessments, perform, onDesignChange }: Pick<Actions, 'bank' | 'perform'> & {
  publishedAssessments: Record<string, string>; onDesignChange: (design: SlotDesign | undefined) => void;
}) {
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [design, setDesign] = useState<SlotDesign>();
  const [rack, setRack] = useState('OTC-01');
  const [slot, setSlot] = useState(1);
  const [medicine, setMedicine] = useState('');
  const [selectable, setSelectable] = useState(true);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ReturnType<typeof inspectSlotDesignWorkbook>>();
  const [feedback, setFeedback] = useState('');
  const [publishedSlotCodes, setPublishedSlotCodes] = useState<string[]>([]);
  function changeDesign(value: SlotDesign | undefined) { setDesign(value); onDesignChange(value); }
  useEffect(() => {
    let detached = false;
    void publicSheetsRepository().then((repository) => repository?.publishedSlotDesignCodes()).then((codes) => {
      if (!detached) setPublishedSlotCodes(codes ?? []);
    }).catch(() => { if (!detached) setPublishedSlotCodes([]); });
    return () => { detached = true; };
  }, []);
  const allCodes = [...new Set([...publishedSlotCodes, ...Object.keys(publishedAssessments)])].sort();
  useEffect(() => {
    if (!code) { changeDesign(undefined); return; }
    // A just-entered new code already has an empty in-memory design from startNew().
    // Do not start a public read that could finish after the teacher has edited it.
    if (!publishedSlotCodes.includes(code) && !Object.hasOwn(publishedAssessments, code)) return;
    let detached = false;
    changeDesign(undefined);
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
        if (!detached) changeDesign({ code, racks: published?.racks ?? fallback?.edition.pharmacy.racks ?? [],
          updatedAt: published?.publishedAt ?? '', publishedVersion: published?.versionId ?? fallback?.edition.version });
      } catch (error) {
        if (!detached) changeDesign({ code, racks: [], updatedAt: '' });
      }
    })();
    return () => { detached = true; };
  }, [code, publishedAssessments, publishedSlotCodes]);
  function startNew() {
    const normalized = newCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(normalized)) throw new Error('組卷編號需為 6 位英數字，例如 DEMO32。');
    setCode(normalized);
    setNewCode('');
    changeDesign({ code: normalized, racks: [], updatedAt: '' });
    setPreview(undefined);
    setFile(undefined);
  }
  function addPlacement() {
    if (!design) throw new Error('請先選擇或建立組卷編號。');
    if (!medicine || !Number.isInteger(slot) || slot < 1 || slot > slots.length) throw new Error('請選擇有效格位與藥品。');
    const current = design.racks.find(({ rackId }) => rackId === rack);
    if (current?.placements.some(({ slotIndex }) => slotIndex === slot - 1)) throw new Error('此格位已有藥品，請先移除或改用其他格位。');
    const placements = [...(current?.placements ?? []), { slotIndex: slot - 1, medicineId: medicine, selectable }];
    const next = { ...design, racks: [...design.racks.filter(({ rackId }) => rackId !== rack), { rackId: rack, placements }] };
    changeDesign(next);
    setPreview(undefined);
  }
  function updateRacks(racks: SlotDesign['racks']) {
    if (!design) return;
    changeDesign({ ...design, racks });
    setPreview(undefined);
  }
  function downloadWorkbook() {
    if (!design) throw new Error('請先建立或選擇組卷編號。');
    const bytes = slotDesignWorkbook(design);
    download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `組卷格位-${design.code}.xlsx`);
  }
  const imported = preview?.code === code ? preview : undefined;
  return <>
    <p>每個 6 位組卷編號只對應一組目前格位。清單只顯示已發布的代碼；新編號與修改內容只暫存在目前頁面，按「發布／覆蓋」並通過讀回驗證後才會對學生生效。離開頁面前請先發布。已發布評量的歷史版本仍保留原快照。</p>
    <div className="bank-grid">
      <label>選擇組卷編號<select value={code} onChange={(event) => { setCode(event.target.value); setPreview(undefined); }}>
        <option value="">選擇已發布的組卷編號</option>{allCodes.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <label>新增組卷編號<input value={newCode} maxLength={6} placeholder="例如 DEMO32" onChange={(event) => setNewCode(event.target.value.toUpperCase())} /></label>
      <button type="button" onClick={() => {
        try { startNew(); setFeedback('格位只暫存在目前管理工作階段；請發布後才會對學生生效。'); }
        catch (failure) { setFeedback(message(failure)); }
      }}>建立／編輯此編號</button>
    </div>
    {design && <>
      <section className="bank-preview"><h2>{design.code} · 格位設計</h2>
        <p>{design.publishedVersion ? `目前已發布版本 ${design.publishedVersion}；畫面上的修改尚未生效，再次發布會覆蓋此代碼的目前格位。` : '新代碼尚未發布；目前修改只在此頁暫存。'}</p>
        <div className="bank-grid">
          <label>藥架<select value={rack} onChange={(event) => setRack(event.target.value)}>{c05Positions.map(({ id }) => <option key={id}>{id}</option>)}</select></label>
          <label>格位<input type="number" min={1} max={slots.length} value={slot} onChange={(event) => setSlot(Number(event.target.value))} /></label>
          <label>藥品<select value={medicine} onChange={(event) => setMedicine(event.target.value)}><option value="">選擇藥品</option>
            {bank.medicines.map((item) => <option key={item.id} value={item.id}>{item.genericName} · {item.id}</option>)}</select></label>
          <label><input type="checkbox" checked={selectable} onChange={(event) => setSelectable(event.target.checked)} /> 學生可選取</label>
        </div>
        <div className="actions"><button type="button" onClick={() => void perform(addPlacement)}>新增格位</button>
          <button type="button" onClick={() => void perform(downloadWorkbook)}>下載目前格位 Excel</button>
          <button type="button" className="primary" disabled={!googleSession()} onClick={() => void perform(async () => {
            if (!confirm(`直接發布 ${design.code} 的格位設計？學生端之後以此編號進入時會使用新版格位；歷史評量快照不變。`)) return;
            const result = await publishSlotDesign(design, bank);
            const updated = { ...design, publishedVersion: result.versionId, updatedAt: result.publishedAt };
            changeDesign(updated);
            setPublishedSlotCodes((current) => [...new Set([...current, design.code])].sort());
            setFeedback(`${design.code} 格位已發布並完成讀回驗證。`);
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
              changeDesign(next);
              setFeedback('Excel 格位已套用到目前畫面，尚未發布；發布後才會對學生生效。');
              setPreview(undefined); setFile(undefined);
            })}>套用到此頁</button>
          </>}</section>}
      </section>
      {feedback && <p role="status">{feedback}</p>}
      <ul>{design.racks.flatMap(({ rackId, placements }) => placements.map(({ slotIndex, medicineId, selectable }) => <li key={rackId + slotIndex}>
        {rackId} 第 {slotIndex + 1} 格 · {medicineId} · {selectable ? '可選' : '不可選'}{' '}
        <button type="button" onClick={() => updateRacks(design.racks.map((row) => row.rackId === rackId
          ? { ...row, placements: row.placements.filter((item) => item.slotIndex !== slotIndex) } : row))}>移除格位</button>
      </li>))}</ul>
    </>}
  </>;
}

function ReleaseForm({ bank, history, catalog, persist, perform, workingSlotDesign }: Actions & {
  catalog: Catalog; workingSlotDesign?: SlotDesign;
}) {
  const [draft, setDraft] = useState(() => ({ ...emptyAssessment(), name: '新教師評量', version: 'assessment-' + crypto.randomUUID() }));
  const [publishedSlotForCode, setPublishedSlotForCode] = useState<{ code: string; racks: Assessment['racks'] }>();
  const [checked, setChecked] = useState('');
  const [diagnostics, setDiagnostics] = useState<{ ok: number; errors: string[] }>();
  const [filter, setFilter] = useState('');
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [material, setMaterial] = useState('');
  const [kind, setKind] = useState('');
  const [publicDetails, setPublicDetails] = useState('');
  const [published, setPublished] = useState<{ code: string; version: string; url: string }>();
  const publishedKeys = new Set(history.published.map(revisionKey));
  const revisions = [...bank.revisions.filter((item) => !publishedKeys.has(revisionKey(item))), ...history.published];
  const releaseBank = { ...bank, revisions };
  const normalizedCode = draft.code.trim().toUpperCase();
  useEffect(() => {
    let detached = false;
    setPublishedSlotForCode(undefined);
    if (!normalizedCode) return () => { detached = true; };
    void publicSheetsRepository().then((repository) => repository?.currentSlotDesign(normalizedCode)).then((design) => {
      if (!detached && design) setPublishedSlotForCode({ code: normalizedCode, racks: design.racks });
    }).catch(() => { if (!detached) setPublishedSlotForCode(undefined); });
    return () => { detached = true; };
  }, [normalizedCode]);
  const effectiveDraft = workingSlotDesign?.code === normalizedCode
    ? { ...draft, racks: workingSlotDesign.racks }
    : publishedSlotForCode?.code === normalizedCode
    ? { ...draft, racks: publishedSlotForCode.racks } : draft;
  const localDictionary = usableDictionaryDraft(bank, catalog.dictionary)?.dictionary;
  const latestById = latestCases(revisions);
  const ids = assessmentCaseIds(draft);
  const candidates = [...latestById.values()].filter((item) => caseEnabled(bank, item) &&
    (catalog.dictionaries.has(item.taxonomyVersion) || localDictionary?.version === item.taxonomyVersion) &&
    (!kind || item.question.kind === kind) && (item.caseId + ' ' + item.question.title).toLowerCase().includes(filter.toLowerCase()) &&
    matchesClassification(item, draft.entryMode ?? '', topic, difficulty, material));
  const signature = JSON.stringify([draft.name, draft.code, draft.version, effectiveDraft.racks, draft.active, draft.schedule, draft.entryMode,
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
      if (!row || !caseEnabled(bank, row) || (draft.entryMode && !allowsPractice(row.question, draft.entryMode))) { errors.push(id + ' 缺少案例或已停用，請重新選題。'); continue; }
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
    <h2>建立並發布評量</h2>
    <p>組卷內容只暫存在此頁，切換頁面或重新整理會清除；完成檢查後直接發布。代碼只有在公開資料讀回驗證成功後才生效。</p>
    <div className="actions"><button onClick={() => { change({ ...emptyAssessment(), name: '新教師評量', version: 'assessment-' + crypto.randomUUID() }); setPublished(undefined); }}>清空並重新組卷</button></div>
    <div className="bank-grid">
      <label>評量名稱<input value={draft.name} onChange={(event) => change({ ...draft, name: event.target.value })} /></label>
      <label>教師代碼<input value={draft.code} maxLength={6} onChange={(event) => change({ ...draft, code: event.target.value })} /></label>
      <label>教師版本 ID<input value={draft.version} onChange={(event) => change({ ...draft, version: event.target.value })} /></label>
      <label><input type="checkbox" checked={draft.active} onChange={(event) => change({ ...draft, active: event.target.checked })} /> 發布後啟用代碼</label>
      <label>考卷適用入口<select value={draft.entryMode ?? 'teacher-assessment'} onChange={(event) => {
        change({ ...draft, entryMode: event.target.value as AssessmentMode, selectedCaseIds: [], selected: [] });
      }}><option value="teacher-assessment">教師指定藥局</option><option value="personal-assessment">個人藥局考卷</option></select></label>
      <label>出題方式<select value={draft.schedule?.kind ?? 'fixed'} onChange={(event) => change({ ...draft,
        schedule: event.target.value === 'pool' ? { kind: 'pool', counts: { otc: 1, prescription: 1 } } : { kind: 'fixed' } })}>
        <option value="fixed">固定題序</option><option value="pool">題庫抽題</option></select></label>
      {draft.schedule?.kind === 'pool' && <><label>抽 OTC 題數<input type="number" min={0} value={draft.schedule.counts.otc}
        onChange={(event) => change({ ...draft, schedule: { kind: 'pool', counts: { ...(draft.schedule?.kind === 'pool' ? draft.schedule.counts : { otc: 0, prescription: 0 }), otc: Number(event.target.value) } } })} /></label>
        <label>抽 RX 題數<input type="number" min={0} value={draft.schedule.counts.prescription}
          onChange={(event) => change({ ...draft, schedule: { kind: 'pool', counts: { ...(draft.schedule?.kind === 'pool' ? draft.schedule.counts : { otc: 0, prescription: 0 }), prescription: Number(event.target.value) } } })} /></label></>}
    </div>
    <p>{Object.hasOwn(catalog.index.codes, draft.code.toUpperCase()) ? '此代碼已正式發布，請使用新的 6 位代碼。' :
      workingSlotDesign?.code === normalizedCode ? (workingSlotDesign.publishedVersion ? '已套用此代碼目前已發布的格位。' : '已套用本次頁面編輯的格位；學生端尚未生效，需先發布格位。') :
      publishedSlotForCode?.code === normalizedCode ? '已套用此代碼目前已發布的格位。' : '尚未有此代碼的已發布格位設定。'}</p>
    <h3>選題與題序</h3>
    <div className="bank-grid"><label>搜尋選題<input value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
      <label>篩選題型<select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="">全部</option><option value="otc">OTC</option><option value="prescription">RX</option>
      </select></label></div>
    <CaseClassificationFilters rows={[...latestById.values()]} mode={draft.entryMode ?? ''} setMode={() => {}} showMode={false}
      topic={topic} setTopic={setTopic} difficulty={difficulty} setDifficulty={setDifficulty} material={material} setMaterial={setMaterial} />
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
    {draft.entryMode === 'personal-assessment' && <p>個人藥局考卷仍需配置教師參考格位以驗證案例有完整解；學生作答時只使用自己的藥架，不套用參考格位。</p>}
    <p>組卷編號 <strong>{draft.code || '尚未輸入'}</strong> · 已套用 {effectiveDraft.racks.reduce((sum, item) => sum + item.placements.length, 0)} 個格位。
      格位只能在<a href="#slots">組卷格位</a>頁編輯。</p>
    {!effectiveDraft.racks.some(({ placements }) => placements.length) && <p role="alert">尚未建立此組卷編號的格位設定。請到「組卷格位」新增或匯入後直接發布；未完成前無法通過組卷檢查。</p>}
    <ul>{effectiveDraft.racks.map(({ rackId, placements }) => <li key={rackId}>{rackId}：{placements.length} 格（可選 {placements.filter(({ selectable }) => selectable).length} 格）</li>)}</ul>
    <div className="actions">
      <button onClick={() => void perform(async () => {
        diagnose();
        const latest = await loadBankCatalog();
        const result = prepareAssessment(releaseBank, effectiveDraft, releaseDictionary(latest), latest);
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
          url.searchParams.set(draft.entryMode === 'personal-assessment' ? 'personalAssessment' : 'assessment', publication.code);
          await persist({ ...bank, exportedCases: [...new Set([...(bank.exportedCases ?? []), ...result.revisions.map(revisionKey)])] },
            '評量已發布；案例發布狀態已同步。');
          setPublished({ code: publication.code, version: publication.versionId, url: url.href });
          setChecked('發布成功。公開資料讀回驗證完成後才啟用代碼；不需要 GitHub PR。');
          return;
        }
        const bytes = await packageAssessment(releaseBank, effectiveDraft, dictionary, latest);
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
