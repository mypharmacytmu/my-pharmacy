import { useMemo, useState } from 'react';
import { download } from '../download';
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

export function operationReport(run: OperationRun) {
  const attempts = operationAttempts(run);
  const totals = operationTotals(run, attempts.map(({ scoring }) => scoring));
  const personal = run.mode === 'personal';
  const version = personal ? run.session.plan.sourceVersion : run.session.version.version;
  const cases = operationCases(run);
  const stock = availableInventory(operationSnapshot(run));
  const taxonomy = personal ? run.taxonomy : run.session.publication.edition.taxonomy;
  const label = (id: string) => taxonomy.indications.find((item) => item.id === id)?.label ?? id;
  const display = (items: readonly string[]) => items.map(label).join('、') || '無';
  const medicine = (id: string) => {
    const item = stock.get(id);
    return item ? `${item.genericName} · ${item.strength}` : id;
  };
  const planned = personal ? run.session.plan.planned.otc + run.session.plan.planned.prescription : cases.length;
  const diagnostics = personal ? run.session.plan.diagnostics.length : 0;
  const summary = [
    personal ? '個人藥局營業體驗 · 學習與供應能力' : '教師指定藥局評量 · 成績',
    `案例來源版本：${version}`,
    ...(run.mode === 'teacher' ? [`學生姓名：${run.session.studentName}`] : []),
    `完成 ${totals.questions} 題 · 預定 ${planned} 題 · 實際 ${cases.length} 題`,
    `OTC ${cases.filter((question) => question.kind === 'otc').length} 題 · RX ${cases.filter((question) => question.kind === 'prescription').length} 題`,
    `總分 ${formatScore(totals.rawScore)}／${formatScore(totals.maximumScore)} · 百分制 ${formatScore(totals.percentage)}`,
    `整體準確率 ${formatScore(totals.accuracy)}% · 總作答時間 ${formatScore(totals.elapsedSeconds)} 秒`,
    ...(personal ? run.session.plan.shortfalls.map((item) => `${item.kind === 'otc' ? 'OTC' : 'RX'} 減少 ${item.missing} 題：${item.reason === 'insufficient_scoring_data' ? '必要教學資料不足' : '核准案例不足'}`) : []),
    ...(diagnostics ? [`資料不足的未入選案例：${diagnostics} 題`] : []),
  ];

  const items = attempts.map(({ question, answer, scoring, feedback }, index) => {
    const detail = scoring.detail;
    const lines = [
      `作答：${answer.kind === 'unavailable' ? '無法供應' : answer.medicineIds.map(medicine).join('、')}`,
      `準確率 ${formatScore(scoring.accuracy)}% · 速度分 ${formatScore(scoring.speedScore)} · 本題總分 ${formatScore(scoring.score)}`,
      `實際作答時間 ${formatScore(scoring.elapsedSeconds)} 秒`,
    ];
    if (detail.kind === 'otc') {
      lines.push(`已涵蓋：${display(detail.covered)}`, `尚缺：${display(detail.missing)}`,
        `安全違規：${detail.ineligible.map(({ medicineId, reasons }) =>
          `${medicine(medicineId)}（${reasons.map((reason) => safetyReason[reason]).join('、')}）`).join('、') || '無'}`,
        `冗餘品項：${detail.redundantMedicines}`);
    }
    if (detail.kind === 'prescription') {
      lines.push(detail.mismatches.length ? '不符欄位：' + detail.mismatches.map((key) => rxField[key]).join('、') : '處方三欄完全符合。');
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
    return { id: question.id, title: `第 ${index + 1} 題｜${question.title}`, lines };
  });
  return { summary, items };
}

type Report = ReturnType<typeof operationReport>;
type ReviewItem = Report['items'][number];
type PngLine = { text: string; heading: boolean };

export function OperationReview({ item }: { item: ReviewItem }) {
  return <article className="operation-review">
    <h3>{item.title}</h3>
    {item.lines.map((line, index) => <p key={index}>{line}</p>)}
  </article>;
}

function pngPages(report: Report) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  const lines: PngLine[] = [
    ...report.summary.map((text) => ({ text, heading: false })),
    ...report.items.flatMap((item) => [
      { text: item.title, heading: true }, ...item.lines.map((text) => ({ text, heading: false })),
    ]),
  ];
  const wrapped: PngLine[] = [];
  for (const { text, heading } of lines) {
    context.font = `${heading ? '700' : '400'} 21px sans-serif`;
    for (const paragraph of text.split('\n')) {
      let row = '';
      for (const character of paragraph) {
        if (context.measureText(row + character).width > 810 && row) {
          wrapped.push({ text: row, heading });
          row = '';
        }
        row += character;
      }
      wrapped.push({ text: row, heading });
    }
  }
  const pages: PngLine[][] = [];
  for (let index = 0; index < wrapped.length; index += 32) pages.push(wrapped.slice(index, index + 32));
  return pages;
}

async function exportPng(lines: readonly PngLine[], number: number, pages: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = (126 + lines.length * 35) * 2;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  context.scale(2, 2);
  context.fillStyle = '#f4faf6';
  context.fillRect(0, 0, 900, canvas.height / 2);
  context.fillStyle = '#143c30';
  context.font = '700 32px sans-serif';
  context.fillText('My Pharmacy｜營業成果', 42, 54);
  for (const [index, line] of lines.entries()) {
    context.font = `${line.heading ? '700' : '400'} 21px sans-serif`;
    context.fillText(line.text, 42, 104 + index * 35);
  }
  if (pages > 1) {
    context.font = '400 16px sans-serif';
    context.fillText(`第 ${number}／${pages} 頁`, 42, 105 + lines.length * 35);
  }
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (value) => value ? resolve(value) : reject(new Error('PNG encoding failed')), 'image/png',
  ));
  download(blob, `My-Pharmacy-營業成果${pages > 1 ? '-' + number : ''}.png`);
}

export function OperationResults({ report }: { report: Report }) {
  const pages = useMemo(() => {
    try { return pngPages(report); } catch { return []; }
  }, [report]);
  const [error, setError] = useState('');
  return <section className="panel operation-summary">
    <h1>整場營業結果</h1>
    {report.summary.map((line, index) => <p key={index}>{line}</p>)}
    <div className="actions">
      {pages.map((lines, index) => <button key={index} className="primary" onClick={async () => {
        setError('');
        try { await exportPng(lines, index + 1, pages.length); }
        catch { setError('無法產生成績 PNG，請重試。'); }
      }}>{pages.length === 1 ? '下載 PNG' : `下載 PNG 第 ${index + 1} 頁`}</button>)}
    </div>
    {pages.length === 0 && <p role="alert">此瀏覽器無法產生成績 PNG。</p>}
    {error && <p role="alert">{error}</p>}
    {report.items.map((item) => <OperationReview key={item.id} item={item} />)}
  </section>;
}
