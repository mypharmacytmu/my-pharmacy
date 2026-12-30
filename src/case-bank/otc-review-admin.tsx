import { useState } from 'react';
import type { Bank, Dictionary, Revision } from './model';
import { latestCases } from './latest';
import { createReviewedPracticeCase, matchReviewProduct, reviewAnswerCandidates } from './otc-review-import';
import { reviewCases, verdictLabels, previewReviewScore, draftExplanation, type Verdict, type ReviewCase } from './otc-review';

const themes = [...new Set(reviewCases.map((row) => row.theme))];

export default function OtcReviewAdmin({ bank, dictionary, published, onImport }: {
  bank: Bank; dictionary: Dictionary; published: readonly Revision[]; onImport: (row: Revision) => void;
}) {
  const [theme, setTheme] = useState('');
  const [search, setSearch] = useState('');
  const known = latestCases([...bank.revisions, ...published]);
  const remaining = reviewCases.filter(({ id }) => !known.has(id));
  const shown = remaining.filter((row) => (!theme || row.theme === theme) &&
    (row.title + row.id + row.code + row.prompt).toLowerCase().includes(search.toLowerCase().trim()));
  return <section className="bank-preview" aria-label="匯入疾病主題案例">
    <h2>匯入疾病主題案例</h2>
    <p role="note" className="cloud-warning">原始教材草稿未核准。教師逐題核對答案及產品分類後，可匯入個人隨機練習。學生沿用選藥準確率與時間計分，不採用下方臨床評估試算。</p>
    <p>已匯入 {reviewCases.length - remaining.length} / {reviewCases.length} 題；已匯入案例直接在上方共用題庫編輯，避免重複。</p>
    <div className="bank-grid">
      <label>草稿疾病主題<select aria-label="草稿疾病主題" value={theme} onChange={e => setTheme(e.target.value)}><option value="">全部疾病主題</option>{themes.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>搜尋主題案例<input placeholder="案例名稱、ID 或進貨代碼" value={search} onChange={e => setSearch(e.target.value)} /></label>
    </div>
    <p role="status">顯示 {shown.length} / {remaining.length} 題草稿</p>
    {shown.map(row => <ReviewCard key={row.id} row={row} bank={bank} dictionary={dictionary} published={published} onImport={onImport} />)}
    {!shown.length && <p>沒有符合條件的案例。</p>}
  </section>;
}
function ReviewCard({row, bank, dictionary, published, onImport}: {
  row: ReviewCase; bank: Bank; dictionary: Dictionary; published: readonly Revision[]; onImport: (row: Revision) => void;
}) {
  const candidates = reviewAnswerCandidates(row);
  const [accepted, setAccepted] = useState<string[]>(candidates.filter((item) => item.verdict === 'preferred').map(({ id }) => id));
  const [confirmed, setConfirmed] = useState(false);
  const [pregnancy, setPregnancy] = useState<'yes' | 'no' | 'unknown'>(row.id === 'WA-D02' ? 'unknown' : 'no');
  const [importError, setImportError] = useState('');
  const missing = accepted.filter((id) => {
    const item = matchReviewProduct(bank, candidates.find((candidate) => candidate.id === id)!);
    return !item || item.indicationIds === undefined || !item.drugClassId || !item.pregnancyStatus;
  });
  const [verdict,setVerdict] = useState<Verdict | ''>('');
  const [chosen,setChosen] = useState('');
  const [assessment,setAssessment] = useState(false);
  const [safety,setSafety] = useState(false);
  const [counsel,setCounsel] = useState(false);
  const selected = row.products.find(p => p.id === chosen);
  const score = previewReviewScore(selected,{assessment,safety,counsel});
  return <details className="bank-preview" style={{marginBottom: '1rem'}}>
    <summary><strong>{row.title}</strong> · {row.theme} · {row.code} · {row.id}</summary>
    <h3>病人情境</h3><p>{row.prompt}</p>
    <h3>藥品適用性核對表</h3>
    <label>依案例判定篩選<select aria-label="依案例判定篩選" value={verdict} onChange={e => setVerdict(e.target.value as Verdict | '')}>
      <option value="">全部判定</option>{Object.entries(verdictLabels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>
    <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left'}}>
      <thead><tr><th>商品名／成分</th><th>教材分類</th><th>案例判定</th><th>理由</th></tr></thead>
      <tbody>{row.products.filter(p=>!verdict||p.verdict===verdict).map(p=><tr key={p.id} style={{borderBottom:'1px solid #cbd5e1'}}>
        <td style={{padding:'0.5rem'}}><strong>{p.brand}</strong><div>{p.genericName} · {p.strength} · {p.dosageFormId}</div></td>
        <td>{p.classification}</td><td>{verdictLabels[p.verdict]}</td><td>{p.reason}</td>
      </tr>)}</tbody>
    </table></div>
    <h3>匯入個人隨機練習</h3>
    <p>此題限選一項。依既有成分、劑量、劑型辨識合格答案，同三欄的不同品牌視為等價；若等價品牌仍待核對，須逐一確認後一併選入。RX 與不適合品項不能選入。若未進貨合格品項，沿用「無法供應」判定。目標時間暫定 60 秒，可在匯入後編輯。</p>
    <fieldset><legend>確認可接受答案（多選代表任一項可作答）</legend>
      {candidates.map((item) => <label key={item.id}><input type="checkbox" checked={accepted.includes(item.id)} onChange={(event) => {
        setAccepted((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id)); setConfirmed(false);
      }} /> {item.brand} · {item.id} · {item.classification} · {verdictLabels[item.verdict]}{matchReviewProduct(bank, item) && ' → 共用藥品 ' + matchReviewProduct(bank, item)?.id}</label>)}
    </fieldset>
    {missing.length > 0 && <p role="alert">以下答案尚未在共用藥品字典確認完整成分、劑量、分類及安全資料：{missing.join('、')}。請先到 <a href="#catalog">藥品與字典</a> 核對。</p>}
    <label>案例懷孕狀態<select value={pregnancy} onChange={(event) => { setPregnancy(event.target.value as typeof pregnancy); setConfirmed(false); }}><option value="no">否</option><option value="yes">是</option><option value="unknown">未知</option></select></label>
    <label><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> 我已核對題目、產品分類（含未分類品項）、答案及解析，確認可供學生個人練習。</label>
    {importError && <p role="alert" className="error">{importError}</p>}
    <button className="primary" disabled={!confirmed || !accepted.length || missing.length > 0} onClick={() => {
      setImportError('');
      try { onImport(createReviewedPracticeCase(bank, row, accepted, dictionary, new Date().toISOString(), crypto.randomUUID(), published, pregnancy)); }
      catch (error) { setImportError(error instanceof Error ? error.message : String(error)); }
    }}>確認匯入個人練習</button>
    <h3>原草稿評分試算（不套用至學生）</h3>
    <p>本題採單一主要產品選擇：優先 50 分、條件式 25 分、不適合 0 分、安全警訊 0 分且安全項目不得分（總分上限 40）。待核對品項不計分，須人工審查。其餘項目由教師核對。</p>
    <label>試算選擇商品<select aria-label="試算選擇商品" value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">請選一項</option>{row.products.map(p=><option key={p.id} value={p.id}>{p.brand} — {p.strength}</option>)}</select></label>
    <p><label><input type="checkbox" checked={assessment} onChange={e=>setAssessment(e.target.checked)}/> Assessment（20 分）：{row.assessment}</label></p>
    <p><label><input type="checkbox" checked={safety} onChange={e=>setSafety(e.target.checked)}/> Medication Safety（20 分）：{row.safety}</label></p>
    <p><label><input type="checkbox" checked={counsel} onChange={e=>setCounsel(e.target.checked)}/> Patient Counseling（10 分）：{row.counsel}</label></p>
    <p role="status"><strong>{score ? `試算：${score.total} / 100（選藥 ${score.selection}、評估 ${score.assessment}、安全 ${score.safety}、衛教 ${score.counsel}）` : selected ? '此品項待核對，暫不產生分數。' : '請先選擇產品。'}</strong></p>
    <h3>成績卡詳解草稿</h3>
    <p>核准前僅供教師審查；核實內容後可複製至案例的「教師解析」欄位，正式發佈後學生才能在成績中閱讀。參考文獻行會轉為可點擊連結。</p>
    <label>待審查詳解<textarea rows={10} readOnly value={draftExplanation(row)} style={{width:'100%'}} /></label>
    <h3>審查參考</h3><ul>{row.sources.map(([label,url])=><li key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
  </details>;
}
