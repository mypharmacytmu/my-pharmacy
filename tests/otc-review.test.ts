import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { reviewCases, previewReviewScore, verdictLabels } from '../src/case-bank/otc-review';
test('review drafts map every listed brand and clinical identity to immutable teaching resources', () => {
  expect(reviewCases).toHaveLength(10);
  expect(new Set(reviewCases.map(c=>c.id)).size).toBe(10);
  const index=JSON.parse(readFileSync('public/teaching/index.json','utf8'));
  for(const c of reviewCases) {
    expect(c.products.some(p=>p.verdict==='preferred')).toBe(true);
    expect(c.sources.length).toBeGreaterThan(0);
    for(const p of c.products) {
      expect(index.codes[p.code].manifest).toBe(p.manifest);
      const pack=JSON.parse(readFileSync('public/teaching/'+p.manifest,'utf8'));
      const m=pack.medicines[Number(p.id.split(':')[1])-1];
      for(const key of ['brand','genericName','strength','dosageFormId'] as const) expect(p[key]).toBe(m[key]);
      expect(p.classification).toBe(m.classification ?? '未分類');
      expect(verdictLabels[p.verdict]).toBeTruthy();
      if(p.classification==='RX') expect(p.verdict).not.toBe('preferred');
    }
  }
});
test('draft score uses explicit categories and blocks unreviewed products', () => {
 const all={assessment:true,safety:true,counsel:true};
 const items=reviewCases.flatMap(c=>c.products);
 const score=(v: typeof items[number]['verdict'])=>previewReviewScore(items.find(p=>p.verdict===v),all);
 expect(score('preferred')?.total).toBe(100);
 expect(score('alternative')?.total).toBe(75);
 expect(score('notfit')?.total).toBe(50);
 expect(score('unsafe')?.total).toBe(30);
 expect(score('review')).toBeNull();
 expect(previewReviewScore(undefined,all)).toBeNull();
});
