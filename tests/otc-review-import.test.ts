import { expect, test } from 'vitest';
import { reviewCases } from '../src/case-bank/otc-review';
import { createReviewedPracticeCase, reviewAnswerCandidates } from '../src/case-bank/otc-review-import';
import { blankBank, validateBackup, type Bank, type Dictionary } from '../src/case-bank/model';
import { buildPersonalPracticePayload } from '../src/google/personal-practice-pool';
import { scoreAnswer } from '../src/simulation/engine';
import type { SimulationCase, PharmacySnapshot } from '../src/simulation/model';
import { personalPracticeCaseIds, setCasePracticeModes } from '../src/case-bank/latest';

const dictionary: Dictionary = { schemaVersion: 1, version: 'test-taxonomy', indications: [{ id: 'CLINICAL', label: '既有適應症', status: 'active' }],
  drugClasses: [{ id: 'CLASS', label: '既有藥理分類', status: 'active' }] };
const products = [...new Map(reviewCases.flatMap(({ products }) => products.map((item) => [item.id, item] as const))).values()];
const bank: Bank = { ...blankBank, updatedAt: '2026-12-30T00:00:00Z', dictionaryDraft: undefined, medicines: products.map((product) => ({
  id: product.id.replace(':', '-'), genericName: product.genericName, strength: product.strength, dosageFormId: product.dosageFormId,
  indicationIds: ['CLINICAL'], drugClassId: 'CLASS', pregnancyStatus: 'allowed',
})), brands: Object.fromEntries(products.map(({ id, brand }) => [id.replace(':', '-'), brand])) };
const registry = new Map([[dictionary.version, dictionary]]);
const now = '2026-12-30T00:00:00Z';

test('all ten drafts can be teacher-confirmed into random practice, not assessments, without changing the master medicinal classifications', async () => {
  const revisions = reviewCases.map((row) => createReviewedPracticeCase(bank, row,
    reviewAnswerCandidates(row).filter(({ verdict }) => verdict === 'preferred' || verdict === 'review').map(({ id }) => id), dictionary, now, row.id + '-v1'));
  const saved = validateBackup({ ...bank, revisions }, dictionary, [], registry);
  expect(personalPracticeCaseIds(saved)).toHaveLength(10);
  expect(saved.revisions.every(({ question }) => question.teaching?.modes.join() === 'random-practice')).toBe(true);
  expect(() => setCasePracticeModes(saved, [], [revisions[0].caseId], ['teacher-assessment'], now)).toThrow('僅支援個人隨機練習');
  const payload = await buildPersonalPracticePayload(saved, 'reviewed', new Map(), registry);
  expect(payload.caseCount).toBe(10);
  for (const revision of revisions) {
    const marker = 'PRACTICE_ANSWER_' + revision.caseId;
    const row = payload.rows.personal_practice_cases.find((item) => item[1] === revision.caseId)!;
    const question = JSON.parse(String(row[9]));
    expect(question.requiredIndicationIds).toEqual([marker]);
    expect(question.reviewedAnswerMedicineIds).toBeUndefined();
    const tagged = payload.rows.personal_practice_medicines.filter((item) => JSON.parse(String(item[6])).includes(marker)).map((item) => item[1]);
    expect(tagged).toEqual(expect.arrayContaining([...(revision.question as Extract<typeof revision.question, {kind:'otc'}>).reviewedAnswerMedicineIds!]));
  }
  const ar = payload.rows.personal_practice_medicines;
  expect(JSON.parse(String(ar.find((item) => item[1] === 'AR2026-4')![6]))).not.toContain('PRACTICE_ANSWER_AR-D01');
  expect(bank.medicines.every((medicine) => medicine.indicationIds?.join() === 'CLINICAL')).toBe(true);
  const arRow = payload.rows.personal_practice_cases.find((row) => row[1] === 'AR-D01')!;
  const question = { ...JSON.parse(String(arRow[9])), id: 'AR-D01', kind: 'otc', targetSeconds: 60 } as SimulationCase;
  const available = bank.medicines.filter(({ id }) => ['AR2026-4', 'AR2026-5'].includes(id)).map((medicine) => ({
    ...medicine, indicationIds: JSON.parse(String(ar.find((item) => item[1] === medicine.id)![6])),
  }));
  const snapshot: PharmacySnapshot = { source: 'personal', layoutVersion: 'c05', medicines: available,
    racks: [{ rackId: 'OTC-01', placements: available.map(({ id }, slotIndex) => ({ slotIndex, medicineId: id, selectable: true })) }] };
  expect(scoreAnswer(question, snapshot, { kind: 'medicines', medicineIds: ['AR2026-5'] }, 30)).toMatchObject({ status: 'scored', accuracy: 100, score: 100 });
  expect(scoreAnswer(question, snapshot, { kind: 'medicines', medicineIds: ['AR2026-4'] }, 30)).toMatchObject({ status: 'scored', accuracy: 0, score: 20 });
  expect(scoreAnswer(question, { ...snapshot, racks: [{ rackId: 'OTC-01', placements: [{ slotIndex: 0, medicineId: 'AR2026-4', selectable: true }] }] }, { kind: 'unavailable' }, 30))
    .toMatchObject({ status: 'scored', accuracy: 100 });

});

test('reject missing products, unsuitable answers, and repeat import', () => {
  const row = reviewCases[0];
  const preferred = row.products.find(({ verdict }) => verdict === 'preferred')!;
  const unsafe = row.products.find(({ verdict }) => verdict === 'unsafe')!;
  expect(() => createReviewedPracticeCase({ ...bank, medicines: [] }, row, [preferred.id], dictionary, now, 'r1')).toThrow('共用藥品資料');
  expect(() => createReviewedPracticeCase(bank, row, [unsafe.id], dictionary, now, 'r1')).toThrow('不適合');
  const revision = createReviewedPracticeCase(bank, row, [preferred.id], dictionary, now, 'r1');
  expect(() => createReviewedPracticeCase({ ...bank, revisions: [revision] }, row, [preferred.id], dictionary, now, 'r2')).toThrow('已存在');
});

test('the unclassified equivalent brand must be explicitly reviewed before importing the headache case', () => {
  const row = reviewCases.find(({ id }) => id === 'AN-D01')!;
  expect(() => createReviewedPracticeCase(bank, row, ['AN2026:3'], dictionary, now, 'r1')).toThrow('等價品牌');
  expect(reviewAnswerCandidates(row).map(({ id }) => id)).toContain('AN2026:2');
});
