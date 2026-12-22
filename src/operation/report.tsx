import { prescriptionAnswerIds } from '../simulation/model';
import { useLayoutEffect, useRef, useState } from 'react';
import { formLabel } from '../model';
import { download } from '../download';
import { medicineDisplayName } from './medicine-display';
import { parseExplanation, renderExplanationText } from './explanation';
import { availableInventory, checkSafety } from '../simulation/engine';
import { operationAttempts, operationCases, operationSnapshot, operationTotals, type OperationRun } from './run';

export const formatScore = (value: number | null) => value === null ? '—' : value.toFixed(1);

const safetyReason = {
  allergy_match: '符合案例過敏分類',
  missing_drug_class: '缺藥理分類',
  pregnancy_contraindicated: '指定懷孕條件下不可用',
  pregnancy_data_insufficient: '懷孕安全資料不足',
};
const rxField = { genericName: '學名', strength: '劑量', dosageFormId: '劑型' };
const correctUnavailableThreshold = 2;
const emptyPharmacyScoreMessage = '這間藥局怎麼甚麼都沒賣?';

export function operationReport(run: OperationRun, teacherBrands: Readonly<Record<string, string>> = {}) {
  const attempts = operationAttempts(run);
  const totals = operationTotals(run, attempts.map(({ scoring }) => scoring));
  const personal = run.mode === 'personal';
  const version = personal ? run.session.plan.sourceVersion : run.session.version.version;
  const cases = operationCases(run);
  const snapshot = operationSnapshot(run);
  const stock = availableInventory(snapshot);
  const taxonomy = personal ? run.taxonomy : run.session.publication.edition.taxonomy;
  const label = (id: string) => taxonomy.indications.find((item) => item.id === id)?.label ?? id;
  const display = (items: readonly string[]) => items.map(label).join('、') || '無';
  const brandFor = (id: string) => !personal && Object.hasOwn(teacherBrands, id) ? teacherBrands[id] : undefined;
  const medicine = (id: string, withForm = false) => {
    const item = withForm ? snapshot.medicines.find((entry) => entry.id === id) : stock.get(id);
    return item ? `${medicineDisplayName(item, brandFor(id))} · ${item.strength}${withForm ? ' · ' + formLabel(item.dosageFormId) : ''}` : id;
  };
  const selectedBrands = [...new Set(attempts.flatMap(({ answer }) => answer.kind === 'medicines'
    ? answer.medicineIds.flatMap((id) => brandFor(id) ? [brandFor(id)!.trim()] : []) : []))].filter(Boolean);
  const brandSummary = selectedBrands.length
    ? `選用商品：${selectedBrands.slice(0, 3).join('、')}${selectedBrands.length > 3 ? ` 等 ${selectedBrands.length} 種（完整紀錄見詳解）` : ''}`
    : undefined;
  const planned = personal ? run.session.plan.planned.otc + run.session.plan.planned.prescription : cases.length;
  const diagnostics = personal ? run.session.plan.diagnostics.length : 0;
  const correctUnavailableCount = personal ? attempts.filter(({ answer, scoring }) =>
    answer.kind === 'unavailable' && scoring.detail.kind === 'unavailable' && scoring.detail.feasibility === 'unsolvable').length : 0;
  const scoreMessage = correctUnavailableCount >= correctUnavailableThreshold ? emptyPharmacyScoreMessage : undefined;
  const summary = [
    '教學模擬用途，非實際用藥建議。',
    personal
      ? run.experience === 'assessment' ? '固定考卷 · 我的藥局營業練習' : '隨機個人練習 · 學習與供應能力'
      : '教師指定藥局評量 · 成績',
    ...(run.mode === 'teacher' || run.experience !== 'assessment' ? [`案例來源版本：${version}`] : []),
    ...(run.mode === 'teacher' ? [`學生姓名：${run.session.studentName}`] : run.studentName ? [`學生姓名：${run.studentName}`] : []),
    `完成 ${totals.questions} 題 · 預定 ${planned} 題 · 實際 ${cases.length} 題`,
    `OTC ${cases.filter((question) => question.kind === 'otc').length} 題 · RX ${cases.filter((question) => question.kind === 'prescription').length} 題`,
    scoreMessage ?? `總分 ${formatScore(totals.rawScore)}／${formatScore(totals.maximumScore)} · 百分制 ${formatScore(totals.percentage)}`,
    ...(!scoreMessage ? [`整體準確率 ${formatScore(totals.accuracy)}%`] : []),
    `總作答時間 ${formatScore(totals.elapsedSeconds)} 秒`,
    '本版成績依選藥準確率與作答時間計算；臨床問診及衛教能力尚未獨立計分。',
    ...(personal ? run.session.plan.shortfalls.map((item) => `${item.kind === 'otc' ? 'OTC' : 'RX'} 減少 ${item.missing} 題：${item.reason === 'insufficient_scoring_data' ? '必要教學資料不足' : '核准案例不足'}`) : []),
    ...(diagnostics ? [`資料不足的未入選案例：${diagnostics} 題`] : []),
  ];

  const items = attempts.map(({ question, answer, scoring, feedback }, index) => {
    const detail = scoring.detail;
    const lines = [
      `作答：${answer.kind === 'unavailable' ? '無法供應' : answer.medicineIds.map((id) => medicine(id)).join('、')}`,
      `準確率 ${formatScore(scoring.accuracy)}% · 速度分 ${formatScore(scoring.speedScore)} · 本題總分 ${formatScore(scoring.score)}`,
      `實際作答時間 ${formatScore(scoring.elapsedSeconds)} 秒`,
    ];
    if (question.kind === 'otc') {
      lines.push(`合格答案須涵蓋：${display(question.requiredIndicationIds)}，最多 ${question.maxDistinctMedicines} 項`);
      const classes = question.allergyDrugClassIds.map((id) => taxonomy.drugClasses.find((item) => item.id === id)?.label ?? id);
      lines.push(`安全條件：過敏分類 ${classes.join('、') || '未指定'} · 懷孕 ${{ yes: '是', no: '否', unknown: '未知' }[question.pregnancy]}`);
    } else {
      const required = prescriptionAnswerIds(question).map((id) => medicine(id, true));
      lines.push(`正確處方：${required.join('、')}`);
    }
    if (detail.kind === 'otc') {
      lines.push(`已涵蓋：${display(detail.covered)}`, `尚缺：${display(detail.missing)}`,
        `安全違規：${detail.ineligible.map(({ medicineId, reasons }) =>
          `${medicine(medicineId)}（${reasons.map((reason) => safetyReason[reason]).join('、')}）`).join('、') || '無'}`,
        `冗餘品項：${detail.redundantMedicines}`);
    }
    if (detail.kind === 'prescription') {
      lines.push(detail.mismatches.length ? '不符欄位：' + detail.mismatches.map((key) => rxField[key]).join('、') : '處方三欄完全符合。');
    }
    if (detail.kind === 'prescription_set') {
      const list = (ids: readonly string[]) => ids.map((id) => medicine(id, true)).join('、') || '無';
      lines.push(scoring.accuracy === 100 ? '處方完全正確。' : '處方未完全正確。',
        `正確選取：${list(detail.matchedMedicineIds)}`,
        `未選到的必要藥品：${list(detail.missingMedicineIds)}`,
        `額外選取的藥品：${list(detail.extraMedicineIds)}`);
    }
    if (detail.kind === 'unavailable') lines.push(detail.feasibility === 'unsolvable' ? '正確判斷無法供應。' : '庫存有完整解，本次無法供應判斷不正確。');
    if (feedback) {
      lines.push(feedback.supply.status === 'solvable' ? '藥局供應能力：可完整供應。' : '藥局供應能力：無完整可行解。');
      if (question.kind === 'otc') {
        const eligible = [...stock.values()].filter((item) => checkSafety(question, item).status === 'eligible');
        const lacking = question.requiredIndicationIds.filter((id) => !eligible.some((item) => item.indicationIds?.includes(id)));
        if (detail.kind === 'unavailable') lines.push(`作答尚缺：${display(feedback.learning.missingIndicationIds)}`);
        if (lacking.length) lines.push(`可選合格庫存缺口：${display(lacking)}`);
        else if (feedback.supply.status === 'unsolvable') lines.push('合格庫存的標籤聯集完整，但品項上限內無法完整供應。');
      }
    }
    lines.push(`教師解析：${question.explanation}`);
    return { id: question.id, title: `第 ${index + 1} 題｜${question.title}`, lines, explanation: parseExplanation(question.explanation) };
  });
  const strictRx = attempts.filter(({ question }) => question.kind === 'prescription' && question.answerMedicineIds);
  const rxSummary = strictRx.length
    ? `RX 全對 ${strictRx.filter(({ scoring }) => scoring.accuracy === 100).length}／${strictRx.length} 題`
    : undefined;
  return { summary, items, rxSummary, brandSummary, score: formatScore(totals.percentage), scoreMessage, count: totals.questions,
    studentName: run.mode === 'teacher' ? run.session.studentName : run.studentName };
}

type Report = ReturnType<typeof operationReport>;
type ReviewItem = Report['items'][number];

export function OperationReview({ item }: { item: ReviewItem }) {
  return <article className="operation-review">
    <h3>{item.title}</h3>
    {item.lines.slice(0, -1).map((line, index) => <p key={index}>{line}</p>)}
    <section className="operation-explanation">
      <h4>教師解析</h4>
      <p className="operation-prompt">{item.explanation.text || '本題未提供詳細解析。'}</p>
      {item.explanation.references.length > 0 ? <>
        <h5>參考文獻與指引</h5>
        <ul>{item.explanation.references.map(({label,url}) => <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{label}</a></li>)}</ul>
      </> : <p className="operation-reference-note">本題未附文獻連結。</p>}
    </section>
  </article>;
}

export function reportExplanationText(report: Report) {
  return [report.summary.join('\n'), ...report.items.map(item =>
    [item.title, ...item.lines.slice(0, -1), '教師解析：', renderExplanationText(item.explanation)].join('\n')
  )].join('\n\n');
}

const cardTitle = 'My Pharmacy v25｜成績卡';
const caution = '教學模擬用途，非實際用藥建議。';

async function exportPng(report: Report, date: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = 720;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  context.scale(2, 2);
  context.fillStyle = '#f0f8ef';
  context.fillRect(0, 0, 900, 360);
  context.fillStyle = '#173c30';
  context.font = '700 32px sans-serif';
  context.fillText(cardTitle, 42, 58);
  context.font = '400 25px sans-serif';
  context.fillText(report.studentName ? `${report.studentName} 藥師` : '藥師', 42, 112, 810);
  context.font = report.scoreMessage ? '700 34px sans-serif' : '700 66px sans-serif';
  context.fillText(report.scoreMessage ?? `${report.score} 分`, 42, 200, 810);
  context.font = '400 25px sans-serif';
  context.fillText(`完成 ${report.count} 題 · ${date}`, 42, report.brandSummary ? 236 : 252, 810);
  if (report.rxSummary) context.fillText(report.rxSummary, 42, report.brandSummary ? 263 : 282, 810);
  if (report.brandSummary) {
    context.font = '400 20px sans-serif';
    context.fillText(report.brandSummary, 42, 291, 810);
  }
  context.font = '400 18px sans-serif';
  context.fillText(caution, 42, 317, 810);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (value) => value ? resolve(value) : reject(new Error('PNG encoding failed')), 'image/png',
  ));
  download(blob, 'My-Pharmacy-成績卡.png');
}

export function OperationResults({ report, onRestart }: { report: Report; onRestart?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reopen = useRef<HTMLButtonElement>(null);
  const [details, setDetails] = useState(false);
  const [error, setError] = useState('');
  const [date] = useState(() => new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium' }).format(new Date()));
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function close() {
    dialog.current?.close();
    reopen.current?.focus();
  }

  return <section>
    <button ref={reopen} onClick={() => dialog.current?.showModal()}>開啟營業成果</button>
    {onRestart && <button onClick={onRestart}>再來一次</button>}
    <dialog ref={dialog} className="medicine-label result-modal" aria-labelledby="result-title"
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <h1 id="result-title">{report.studentName ? `${report.studentName}藥師，辛苦了！` : '藥師，辛苦了！'}</h1>
      {details ? <div className="operation-summary">
        {report.summary.map((line, index) => <p key={index}>{line}</p>)}
        {report.items.map((item) => <OperationReview key={item.id} item={item} />)}
      </div> : <>
        <p>你這次的營業成績是……</p>
        <p className={`result-score${report.scoreMessage ? ' result-score-message' : ''}`}>
          {report.scoreMessage ?? `${report.score} 分！`}
        </p>
        <p>完成 {report.count} 題</p>
        {report.brandSummary && <p>{report.brandSummary}</p>}
        <p>本次成績依選藥準確率與作答時間計算；臨床問診及衛教尚未獨立計分。</p>
        <p>查看詳細解析可閱讀各題作答結果、教師說明及已附的參考文獻。</p>
      </>}
      <div className="actions">
        <button onClick={() => setDetails(!details)}>{details ? '返回成績卡' : '查看詳細解析'}</button>
        <button className="primary" onClick={async () => {
          setError('');
          try { await exportPng(report, date); }
          catch { setError('無法產生成績 PNG，請重試。'); }
        }}>下載成績卡</button>
        {details && <button onClick={() => download(new Blob(['\uFEFF', reportExplanationText(report)], {type:'text/plain;charset=utf-8'}), 'My-Pharmacy-詳細解析.txt')}>下載完整詳解</button>}
        {onRestart && <button onClick={onRestart}>再來一次</button>}
        <button onClick={close}>關閉</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </dialog>
  </section>;
}
