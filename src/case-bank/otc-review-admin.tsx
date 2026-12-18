import { useState } from 'react';
import { reviewCases, verdictLabels, previewReviewScore, draftExplanation, type Verdict, type ReviewCase } from './otc-review';

const themes = [...new Set(reviewCases.map((row) => row.theme))];

export default function OtcReviewAdmin() {
  const [theme, setTheme] = useState('');
  const [search, setSearch] = useState('');
  const shown = reviewCases.filter((row) => (!theme || row.theme === theme) &&
    (row.title + row.id + row.code + row.prompt).toLowerCase().includes(search.toLowerCase().trim()));
  return <section className="bank-workspace">
    <h1>疾病主題案例庫</h1>
    <p role="note" className="cloud-warning">教師審查草稿・未核准、未發布。僅供教學設計及計分試算，不供實際用藥決策或學生正式評量。產品分類沿用現有教材，仍須逐項核對 TFDA 仿單；沒有自動判定未分類產品為 OTC。</p>
    <p>既有示範病人案例請至 <a href="#cases">案例題庫</a> 查看；學生示範考卷代碼 DEMO31 不受影響。</p>
    <div className="bank-grid">
      <label>疾病主題<select aria-label="疾病主題" value={theme} onChange={e => setTheme(e.target.value)}><option value="">全部疾病主題</option>{themes.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>搜尋主題案例<input placeholder="案例名稱、ID 或進貨代碼" value={search} onChange={e => setSearch(e.target.value)} /></label>
    </div>
    <p role="status">顯示 {shown.length} / {reviewCases.length} 題草稿</p>
    {shown.map(row => <ReviewCard key={row.id} row={row} />)}
    {!shown.length && <p>沒有符合條件的案例。</p>}
  </section>;
}
function ReviewCard({row}: {row: ReviewCase}) {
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
    <h3>評分依據與試算（滿分 100）</h3>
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
