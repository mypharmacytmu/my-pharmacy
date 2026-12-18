import raw from './otc-review-data.json';

export type Verdict = 'preferred' | 'alternative' | 'notfit' | 'unsafe' | 'review';
export interface ReviewProduct {
  id: string; code: string; manifest: string; brand: string; genericName: string; strength: string;
  dosageFormId: string; classification: string; verdict: Verdict; reason: string;
}
export interface ReviewCase {
  id: string; code: string; theme: string; title: string; prompt: string;
  assessment: string; safety: string; counsel: string; sources: string[][]; products: ReviewProduct[];
}
export const reviewCases = raw as ReviewCase[];
export const verdictLabels: Record<Verdict, string> = {
  preferred: '優先選項', alternative: '條件式選項', notfit: '本題不適合', unsafe: '安全性警訊', review: '待核對／不計分',
};
export interface ReviewChecklist { assessment: boolean; safety: boolean; counsel: boolean }
/** Preview rubric only; does not write to student scores or publication indexes. */
export function previewReviewScore(item: ReviewProduct | undefined, checks: ReviewChecklist) {
  if (!item || item.verdict === 'review') return null;
  const selection = item.verdict === 'preferred' ? 50 : item.verdict === 'alternative' ? 25 : 0;
  const assessment = checks.assessment ? 20 : 0;
  const safety = checks.safety && item.verdict !== 'unsafe' ? 20 : 0;
  const counsel = checks.counsel ? 10 : 0;
  const rawTotal = selection + assessment + safety + counsel;
  return { selection, assessment, safety, counsel, total: item.verdict === 'unsafe' ? Math.min(40, rawTotal) : rawTotal };
}

/** Draft only: copy into a case revision after product and evidence review. */
export function draftExplanation(row: ReviewCase) {
  const preferred = row.products.filter(p=>p.verdict==='preferred').map(p=>`${p.brand}（${p.reason}）`);
  const unsafe = row.products.filter(p=>p.verdict==='unsafe').map(p=>`${p.brand}（${p.reason}）`);
  const details = [
    'Assessment：'+row.assessment,
    'Treatment Recommendation：'+preferred.join('；'),
    'Medication Safety：'+row.safety,
    ...(unsafe.length ? ['本題安全性警訊：'+unsafe.join('；')] : []),
    'Patient Counseling：'+row.counsel,
    ...(row.id==='AR-D01' ? [
      '指引依據：Rhinitis 2020 Practice Parameter，Recommendation 6：需要口服抗組織胺治療過敏性鼻炎時，優先考量第二代而非第一代（強建議，高確定性證據）。理由是第一代較易影響警覺性及駕駛表現。並非所有第二代藥品都完全不嗜睡，仍須核對個別產品與病人的反應。',
    ] : []),
    ...row.sources.map(([label,url])=>'參考文獻：'+label+' | '+url),
  ];
  return details.join('\n');
}
