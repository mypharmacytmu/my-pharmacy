import { useEffect, useState, type FormEvent } from 'react';
import { c05Positions } from '../c05';
import { download } from '../download';
import { slots } from '../model';
import { validateTeacherPublication } from '../simulation/teacher-publication';
import { prescriptionAnswerIds } from '../simulation/model';
import { SimulationValidationError } from '../simulation/validation';
import { loadBankCatalog, loadPublishedHistory, readPublic } from './catalog';
import { blankBank, revisionKey, usableDictionaryDraft, validateBackup, type Assessment, type Bank, type Dictionary, type Revision } from './model';
import { packageAssessment, prepareAssessment } from './publication';
import { readBank, saveBank } from './storage';
import { headers, inspectWorkbook, sheetNames, type Mode } from './workbook';
import { DictionaryAdmin, readLimitedWorkbook } from './dictionary-admin';
import { backupCounts, backupOverlap, createBackup, inspectBackup } from './backup';
import './style.css';

export type BankTab = 'cases' | 'import' | 'release' | 'dictionary';
type Catalog = Awaited<ReturnType<typeof loadBankCatalog>>;
type History = Awaited<ReturnType<typeof loadPublishedHistory>>;
const base = import.meta.env.BASE_URL;
const emptyHistory: History = { published: [], usage: new Map() };
const emptyAssessment = (): Assessment => ({ name: '', code: '', version: '', selected: [], racks: [], active: true });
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
const fullTemplate = 'My_Pharmacy_v25_教師案例編輯模板.xlsx';

export default function CaseBankAdmin({ tab }: { tab: BankTab }) {
  const [state, setState] = useState<Bank>(blankBank);
  const [catalog, setCatalog] = useState<Catalog>();
  const [history, setHistory] = useState(emptyHistory);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [backup, setBackup] = useState<ReturnType<typeof inspectBackup>>();
  const [showBackup, setShowBackup] = useState(false);
  const effective = catalog && (usableDictionaryDraft(state, catalog.dictionary)?.dictionary ?? catalog.dictionary);
  const existing = catalog && backupCounts(state, catalog.dictionaries);
  const incoming = catalog && backup && backupCounts(backup.bank, catalog.dictionaries);
  const overlap = backup && backupOverlap(state, backup.bank);
  function downloadBackup() {
    if (!catalog) return;
    const data = createBackup(state, catalog.dictionary);
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), '我的編輯進度-' + data.createdAt.slice(0, 10) + '.json');
  }
  useEffect(() => {
    let detached = false;
    Promise.all([readBank(), loadBankCatalog()]).then(async ([stored, loaded]) => {
      const published = await loadPublishedHistory(loaded);
      if (!detached) {
        setState(stored.updatedAt ? validateBackup(stored, loaded.dictionary, published.published, loaded.dictionaries) : stored);
        setCatalog(loaded);
        setHistory(published);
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
    await saveBank(saved, previous);
    setState(saved);
    setNotice(feedback);
  }

  return <section className="bank-workspace">
    <h1>{tab === 'cases' ? '案例題庫管理' : tab === 'import' ? 'Excel 匯入' : tab === 'dictionary' ? '分類字典管理' : '評量管理與發布'}</h1>
    <p>尚未發布的資料僅存在目前瀏覽器，換電腦不會自動同步。</p>
    <p>最後更新 {date(state.updatedAt)}{catalog && ' · 分類字典 ' + catalog.dictionary.version}</p>
    <p><a href={base + 'CASE_BANK_GUIDE.html'}>開啟題庫操作手冊</a> · <a href={base + 'CASE_BANK_GUIDE.pdf'}>PDF</a></p>
    {loading && <p role="status">正在讀取題庫…</p>}
    {catalog && <>
      <fieldset className="bank-panel" disabled={busy}>
        <legend>我的編輯進度與備份</legend>
        <p>本機自動儲存會保存已確認的修改。正式發布由維護者另行審核。換電腦請使用備份。</p>
        <div className="actions">
          <button onClick={downloadBackup}>下載我的編輯進度</button>
          <button onClick={() => setShowBackup(!showBackup)}>查看備份內容</button>
          <label>從備份恢復編輯進度 <input aria-label="從備份恢復編輯進度" type="file" accept=".json" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            setBackup(undefined);
            if (file) void perform(async () => {
              if (file.size > 8_000_000) throw new Error('備份檔超過 8 MB。');
              setBackup(inspectBackup(JSON.parse(await file.text()), catalog.dictionary, history.published, catalog.dictionaries));
            });
          }} /></label>
        </div>
        {showBackup && existing && <div>
          <p>案例修訂 {existing.cases}、藥品 {existing.medicines}、評量 {existing.assessments}、字典修改 {existing.changes}。</p>
          <p>目前草稿更新 {date(state.updatedAt)} · 原始字典 {state.dictionaryDraft?.baseVersion ?? catalog.dictionary.version}
            {state.dictionaryDraft ? ' · 包含未發布字典草稿' : ' · 無字典草稿'}</p>
          <p>案例：{state.revisions.map(({ caseId }) => caseId).join('、') || '無'}</p>
          <p>藥品：{state.medicines.map(({ id }) => id).join('、') || '無'}</p>
          <p>評量：{state.assessments.map(({ name }) => name).join('、') || '無'}</p>
        </div>}
        {backup && incoming && existing && overlap && <section className="bank-preview">
          <h2>恢復備份預覽</h2>
          <p>建立時間 {date(backup.createdAt)} · 原始字典 {backup.base || '舊版備份未記錄'}</p>
          <p>案例修訂 {incoming.cases}、藥品 {incoming.medicines}、評量 {incoming.assessments}、字典修改 {incoming.changes}。</p>
          {backup.bank.dictionaryDraft && backup.bank.dictionaryDraft.baseVersion !== catalog.dictionary.version &&
            <p>此備份的字典基於歷史版本。還原後會保留草稿，須處理版本差異才能使用或發布。</p>}
          <p>修訂鍵重疊 {overlap.cases.length} 筆：{overlap.cases.join('、') || '無'}。</p>
          <p>藥品重疊 {overlap.medicines.length} 筆：{overlap.medicines.join('、') || '無'}。</p>
          <p>評量代碼重疊 {overlap.assessments.length} 組：{overlap.assessments.join('、') || '無'}。</p>
          <p>將取代本機全部案例修訂 {existing.cases} 筆、藥品 {existing.medicines} 筆、評量 {existing.assessments} 組
            {overlap.dictionary ? '、字典草稿 ' + overlap.dictionary : ''}，以及商品名和停用記錄。</p>
          <div className="actions">
            <button onClick={downloadBackup}>先下載目前編輯進度</button>
            <button onClick={() => setBackup(undefined)}>取消還原</button>
            <button onClick={() => {
              if (confirm('確認取代全部本機題庫草稿？此動作無法回復。')) void perform(async () => {
                await persist(backup.bank, '備份已還原。'); setBackup(undefined);
              });
            }}>確認取代草稿</button>
          </div>
        </section>}
      </fieldset>
      <fieldset className="bank-panel" disabled={busy} hidden={tab === 'import'}>
        <legend>{tab === 'cases' ? '修訂與歷史' : tab === 'dictionary' ? '版本與分類' : '組卷與驗證'}</legend>
        {tab === 'cases' && effective && <CaseList bank={state} history={history} dictionary={effective} perform={perform} persist={persist} />}
        {tab === 'dictionary' && <DictionaryAdmin bank={state} catalog={catalog} perform={perform} persist={persist} />}
        {tab === 'release' && <ReleaseForm bank={state} catalog={catalog} history={history} perform={perform} persist={persist} />}
      </fieldset>
      <fieldset className="bank-panel" disabled={busy} hidden={tab !== 'import'}>
        <legend>先檢查再匯入</legend>
        <ImportForm bank={state} catalog={catalog} history={history} perform={perform} persist={persist} />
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

function CaseList({ bank, history, dictionary, persist, perform }: Actions & { dictionary: Dictionary }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState('');
  const [editor, setEditor] = useState<{ row?: Revision; copy: boolean }>();
  const visible = [...bank.revisions.filter((item) => !history.published.some((published) => revisionKey(item) === revisionKey(published))), ...history.published];
  const policyFor = (item: Revision) => bank.inactiveKeys?.includes(revisionKey(item)) ? 'inactive' : item.status;
  const shown = visible.filter((item) => (item.caseId + ' ' + item.question.title).toLowerCase().includes(query.toLowerCase()) &&
    (!kind || item.question.kind === kind) && (!status || policyFor(item) === status));
  return <>
    <div className="bank-grid">
      <label>搜尋 ID 或標題<input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <label>題型<select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="">全部題型</option><option value="otc">OTC</option><option value="prescription">RX</option>
      </select></label>
      <label>狀態<select value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">全部狀態</option><option value="active">啟用</option><option value="inactive">停用</option>
      </select></label>
    </div>
    <button className="primary" onClick={() => setEditor({ copy: true })}>新增案例</button>
    {editor && <CaseEditor key={editor.row ? revisionKey(editor.row) + String(editor.copy) : 'new'} dictionary={dictionary}
      revision={editor.row} copy={editor.copy} bank={bank} publishedIds={history.published.map(({ caseId }) => caseId)}
      onCancel={() => setEditor(undefined)} onSave={(item) => void perform(async () => {
        await persist({ ...bank, revisions: editor.copy ? [...bank.revisions, item] :
          bank.revisions.map((row) => revisionKey(row) === revisionKey(item) ? item : row) }, '案例修訂已儲存。');
        setEditor(undefined);
      })} />}
    <ul className="bank-list">
      {shown.map((item) => {
        const key = revisionKey(item);
        const localUsage = bank.assessments.filter((assessment) => assessment.selected.includes(key)).map(({ code, name }) => code || name);
        const usage = [...new Set([...(history.usage.get(key) ?? []), ...localUsage])];
        const editable = item.stage === 'draft';
        const currentTaxonomy = item.taxonomyVersion === dictionary.version;
        const policy = policyFor(item);
        return <li key={key}>
          <strong>{item.question.title}</strong>
          <p>{item.caseId} · {item.question.kind === 'otc' ? 'OTC' : 'RX'} · {policy === 'active' ? '啟用' : '停用'} · {editable ? '草稿' : '已發布'} · {item.review}</p>
          <div className="actions">
            <button onClick={() => setDetail(detail === key ? '' : key)}>歷史與使用情形</button>
            {editable && currentTaxonomy && <button onClick={() => setEditor({ row: item, copy: false })}>編輯草稿</button>}
            <button onClick={() => setEditor({ row: item, copy: true })}>建立新修訂</button>
            <button onClick={() => {
              if (policy === 'active' && !confirm('停用後，此修訂不能供新評量選用。確認停用？')) return;
              const inactiveKeys = policy === 'active' ? [...(bank.inactiveKeys ?? []), key] : (bank.inactiveKeys ?? []).filter((item) => item !== key);
              void perform(() => persist({ ...bank, inactiveKeys }, '案例狀態已儲存。'));
            }}>{policy === 'active' ? '停用' : '啟用'}</button>
          </div>
          {detail === key && <div>
            <p>修訂 {item.revisionId} · 更新 {date(item.updatedAt)} · 評量 {usage.length ? usage.join('、') : '尚未使用'}</p>
            <p>{item.question.prompt}</p>
            <ul>{visible.filter((row) => row.caseId === item.caseId).map((row) => <li key={revisionKey(row)}>
              {row.revisionId} · {row.stage === 'draft' ? '草稿' : '已發布'} · {date(row.updatedAt)}
            </li>)}</ul>
          </div>}
        </li>;
      })}
    </ul>
    {!shown.length && <p>沒有符合條件的案例。</p>}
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
        get('rx'), data.has('approved') ? '已核准' : '待審核', get('title'),
      ]] },
      { sheet: sheetNames[1], data: [headers[1]] },
    ], 'incremental', dictionary, { ...bank, revisions: [] }, { publishedIds, createRevisions: Boolean(revision) });
    const row = preview.next?.revisions[0];
    if (!row) { setError(preview.issues.map(({ field, reason }) => field + ' ' + reason).join('；')); return; }
    if (!revision && bank.revisions.some((item) => item.caseId === row.caseId)) {
      setError('案例 ID 已存在，請使用「建立新修訂」。'); return;
    }
    onSave(revision && !copy ? { ...row, revisionId: revision.revisionId, createdAt: revision.createdAt, status: revision.status } : row);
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
    <label><input type="checkbox" name="personal" defaultChecked={question?.allowPersonalPractice} /> 標示可用於個人練習（不更新全站）</label>
    <label><input type="checkbox" name="approved" /> 我已完成本修訂的教師審核</label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary">儲存案例</button><button type="button" onClick={onCancel}>取消</button></div>
  </form>;
}

function ImportForm({ bank, history, catalog, persist, perform }: Actions & { catalog: Catalog }) {
  const draft = usableDictionaryDraft(bank, catalog.dictionary);
  const [usePublished, setUsePublished] = useState(false);
  const dictionary = !usePublished && draft ? draft.dictionary : catalog.dictionary;
  const [stamp, setStamp] = useState('');
  const [mode, setMode] = useState<Mode>('full');
  const [file, setFile] = useState<File>();
  const [createRevisions, setCreateRevisions] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof inspectWorkbook>>();
  const currentPreview = stamp === bank.updatedAt + '/' + dictionary.version ? preview : undefined;
  return <>
    <p>驗證使用 {dictionary.version} · {dictionary === catalog.dictionary ? '網站已發布字典' : '本機未發布字典草稿'}</p>
    {draft && <label><input type="checkbox" checked={usePublished} onChange={(event) => setUsePublished(event.target.checked)} /> 使用網站已發布字典</label>}
    <div className="bank-grid">
      <label>匯入模式<select value={mode} onChange={(event) => { setMode(event.target.value as Mode); setPreview(undefined); }}>
        <option value="full">完整四表，建立獨立評量草稿</option>
        <option value="incremental">新增案例，只匯入題庫</option>
      </select></label>
      <label>Excel 工作簿<input type="file" accept=".xlsx" onChange={(event) => { setFile(event.target.files?.[0]); setPreview(undefined); }} /></label>
    </div>
    <p><a download href={base + 'templates/' + fullTemplate}>下載四表 Excel</a> · <a download href={base + 'templates/新增案例模板.xlsx'}>下載新增案例 Excel</a></p>
    <label><input type="checkbox" checked={createRevisions} onChange={(event) => { setCreateRevisions(event.target.checked); setPreview(undefined); }} />
      若案例 ID 已存在，建立新修訂並保留歷史</label>
    <p>完整四表的個人練習欄位供驗證，教師發布包只新增獨立評量。</p>
    <details>
      <summary>查看目前可用分類 ID</summary>
      <p>適應症：{dictionary.indications.filter(({ status }) => status === 'active')
        .map(({ id, label }) => id + '（' + label + '）').join('、')}</p>
      <p>藥理及過敏分類：{dictionary.drugClasses.filter(({ status }) => status === 'active')
        .map(({ id, label }) => id + '（' + label + '）').join('、')}</p>
    </details>
    <button className="primary" disabled={!file} onClick={() => void perform(async () => {
      if (!file) throw new Error('請先選擇工作簿。');
      const result = inspectWorkbook(await readLimitedWorkbook(file), mode, dictionary, bank, {
        publishedIds: history.published.map(({ caseId }) => caseId), createRevisions,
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

function ReleaseForm({ bank, history, catalog, persist, perform }: Actions & { catalog: Catalog }) {
  const [index, setIndex] = useState(-1);
  const [draft, setDraft] = useState(emptyAssessment);
  const [checked, setChecked] = useState('');
  const [publicDetails, setPublicDetails] = useState('');
  const [rack, setRack] = useState('OTC-01');
  const [slot, setSlot] = useState(1);
  const [medicine, setMedicine] = useState('');
  const [selectable, setSelectable] = useState(true);
  const publishedKeys = new Set(history.published.map(revisionKey));
  const revisions = [...bank.revisions.filter((item) => !publishedKeys.has(revisionKey(item))), ...history.published];
  const releaseBank = { ...bank, revisions };
  const localDictionary = usableDictionaryDraft(bank, catalog.dictionary)?.dictionary;
  const candidates = revisions.filter((item) => item.status === 'active' &&
    (catalog.dictionaries.has(item.taxonomyVersion) || localDictionary?.version === item.taxonomyVersion)
    && !bank.inactiveKeys?.includes(revisionKey(item)));
  function change(value: Assessment) { setDraft(value); setChecked(''); }
  const rowFor = (key: string) => revisions.find((row) => revisionKey(row) === key);
  function releaseDictionary(latest: Catalog) {
    const version = rowFor(draft.selected[0])?.taxonomyVersion ?? latest.dictionary.version;
    const published = latest.dictionaries.get(version);
    if (published) return published;
    const local = usableDictionaryDraft(bank, latest.dictionary)?.dictionary;
    if (local?.version === version) return local;
    throw new Error('選題所用的字典未發布或草稿已過時。');
  }
  function addPlacement() {
    if (!medicine || !Number.isInteger(slot) || slot < 1 || slot > slots.length) throw new Error('請選擇有效格位與藥品。');
    const current = draft.racks.find(({ rackId }) => rackId === rack);
    if (current?.placements.some(({ slotIndex }) => slotIndex === slot - 1)) throw new Error('此格位已有藥品，請先移除。');
    const placements = [...(current?.placements ?? []), { slotIndex: slot - 1, medicineId: medicine, selectable }];
    change({ ...draft, racks: [...draft.racks.filter(({ rackId }) => rackId !== rack), { rackId: rack, placements }] });
  }
  async function save() {
    if (!draft.name.trim()) throw new Error('請先填寫評量名稱。');
    if (bank.assessments.some((item, i) => i !== index &&
      (item.code.trim().toUpperCase() && item.code.trim().toUpperCase() === draft.code.trim().toUpperCase() ||
      item.version.trim() && item.version.trim() === draft.version.trim()))) throw new Error('此代碼或版本已有本機評量草稿。');
    const next = index >= 0 ? bank.assessments.map((item, i) => i === index ? draft : item) : [...bank.assessments, draft];
    await persist({ ...bank, assessments: next }, '評量草稿已儲存。');
    if (index < 0) setIndex(next.length - 1);
  }
  return <>
    <h2>已發布評量</h2>
    <ul className="bank-list">{Object.entries(catalog.index.codes).map(([code, entry]) => <li key={code}>
      <button onClick={() => void perform(async () => {
        const release = validateTeacherPublication(await readPublic('simulation/' + entry.manifest), entry.manifest);
        setPublicDetails(code + ' · ' + release.edition.version + ' · ' + release.edition.cases.map(({ title }) => title).join('、'));
      })}>{code} · {entry.active ? '啟用' : '停用'}</button>
    </li>)}</ul>
    {publicDetails && <p role="status">{publicDetails}</p>}
    <h2>新評量與本機草稿</h2>
    <div className="actions">
      <button onClick={() => { setIndex(-1); change(emptyAssessment()); }}>新增空白評量</button>
      {bank.assessments.map((item, i) => <button key={i} onClick={() => { setIndex(i); change(item); }}>{item.name} {item.code}</button>)}
    </div>
    <div className="bank-grid">
      <label>評量名稱<input value={draft.name} onChange={(event) => change({ ...draft, name: event.target.value })} /></label>
      <label>教師代碼<input value={draft.code} maxLength={6} onChange={(event) => change({ ...draft, code: event.target.value })} /></label>
      <label>教師版本 ID<input value={draft.version} onChange={(event) => change({ ...draft, version: event.target.value })} /></label>
      <label><input type="checkbox" checked={draft.active} onChange={(event) => change({ ...draft, active: event.target.checked })} /> 發布後啟用代碼</label>
    </div>
    <h3>選題與題序</h3>
    {candidates.map((row) => {
      const key = revisionKey(row);
      return <label key={key}><input type="checkbox" checked={draft.selected.includes(key)} onChange={(event) => change({
        ...draft, selected: event.target.checked ? [...draft.selected, key] : draft.selected.filter((item) => item !== key),
      })} /> {row.question.title}（{row.caseId} · {row.revisionId.slice(0, 8)} · {publishedKeys.has(key) ? '已發布修訂' : row.review}）</label>;
    })}
    <ol>{draft.selected.map((key, i) => {
      function move(step: number) {
        const selected = [...draft.selected];
        [selected[i], selected[i + step]] = [selected[i + step], selected[i]];
        change({ ...draft, selected });
      }
      return <li key={key}>{rowFor(key)?.question.title ?? key}{' '}
        <button disabled={i === 0} onClick={() => move(-1)}>上移</button>{' '}
        <button disabled={i === draft.selected.length - 1} onClick={() => move(1)}>下移</button>{' '}
        <button onClick={() => change({ ...draft, selected: draft.selected.filter((item) => item !== key) })}>移除案例</button>
      </li>;
    })}</ol>
    <h3>教師藥局配置</h3>
    <div className="bank-grid">
      <label>藥架<select value={rack} onChange={(event) => setRack(event.target.value)}>{c05Positions.map(({ id }) => <option key={id}>{id}</option>)}</select></label>
      <label>格位<input type="number" min={1} max={slots.length} value={slot} onChange={(event) => setSlot(Number(event.target.value))} /></label>
      <label>藥品<select value={medicine} onChange={(event) => setMedicine(event.target.value)}><option value="">選擇藥品</option>
        {bank.medicines.map((item) => <option key={item.id} value={item.id}>{item.genericName} · {item.id}</option>)}</select></label>
      <label><input type="checkbox" checked={selectable} onChange={(event) => setSelectable(event.target.checked)} /> 學生可選取</label>
    </div>
    <button onClick={() => void perform(addPlacement)}>加入格位</button>
    <ul>{draft.racks.flatMap(({ rackId, placements }) => placements.map(({ slotIndex, medicineId, selectable }) => <li key={rackId + slotIndex}>
      {rackId} 第 {slotIndex + 1} 格 · {medicineId} · {selectable ? '可選' : '不可選'}{' '}
      <button onClick={() => change({ ...draft, racks: draft.racks.map((row) => row.rackId === rackId ?
        { ...row, placements: row.placements.filter((item) => item.slotIndex !== slotIndex) } : row) })}>移除格位</button>
    </li>))}</ul>
    <div className="actions">
      <button onClick={() => void perform(save)}>儲存評量草稿</button>
      <button onClick={() => void perform(async () => {
        const latest = await loadBankCatalog();
        const result = prepareAssessment(releaseBank, draft, releaseDictionary(latest), latest);
        setChecked(`驗證通過 · ${result.revisions.length} 題 · ${result.version}`);
      })}>檢查評量</button>
      <button className="primary" onClick={() => void perform(async () => {
        const latest = await loadBankCatalog();
        const bytes = await packageAssessment(releaseBank, draft, releaseDictionary(latest), latest);
        download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), 'my-pharmacy-' + draft.code + '-review.zip');
        setChecked('發布包已匯出。交給維護者審閱與發布。');
      })}>檢查並匯出</button>
    </div>
    {checked && <p role="status" className="bank-feedback">{checked}</p>}
  </>;
}
