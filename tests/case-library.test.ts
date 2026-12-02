import { expect, test } from 'vitest';
import { applyCaseUpdate, migrateBank, resolveAssessment } from '../src/case-bank/latest';
import { blankBank, revisionKey, type Revision } from '../src/case-bank/model';
import { mergeLibraryIndex, mergeLibraryMedicines, type LibraryIndex } from '../src/case-bank/library';

const date = '2026-12-02T01:00:00.000Z';
const revision: Revision = {
  caseId: 'RX_1', revisionId: 'r1', taxonomyVersion: 'dict-v1', stage: 'draft', status: 'active', review: '已核准',
  createdAt: date, updatedAt: date,
  question: { id: 'RX_1', kind: 'prescription', title: 'RX', prompt: '處方', explanation: '解析',
    targetSeconds: 60, allowPersonalPractice: false, answerMedicineIds: ['MED1', 'MED2'] },
};
const next = { ...revision, revisionId: 'r2', question: { ...revision.question, title: '修訂版' } };
const assessment = { name: '評量', code: 'RX2501', version: 'rx-v1', selected: ['RX_1/r1'], racks: [], active: true };

test('unchanged content is skipped and only an unpinned draft can be edited in place', () => {
  const bank = { ...blankBank, revisions: [revision] };
  expect(applyCaseUpdate(bank, { ...revision, revisionId: 'r2' }, revision).result).toBe('略過');
  expect(applyCaseUpdate(bank, next, revision).revisions.map(revisionKey)).toEqual(['RX_1/r1']);
  expect(applyCaseUpdate({ ...bank, exportedCases: ['RX_1/r1'] }, next, revision).revisions.map(revisionKey))
    .toEqual(['RX_1/r1', 'RX_1/r2']);
  const published = { ...revision, stage: 'published' as const };
  expect(applyCaseUpdate({ ...bank, revisions: [] }, next, published).revisions.map(revisionKey)).toEqual(['RX_1/r2']);
});

test('migration preserves legacy ordering, duplicates, and broken references for teacher repair', () => {
  const migrated = migrateBank({ ...blankBank, revisions: [revision], assessments: [
    assessment, { ...assessment, selected: ['RX_1/r1', 'broken/r1', 'RX_1/r1'] },
  ] }, []);
  expect(migrated.assessments[1].selectedCaseIds).toEqual(['RX_1', 'broken/r1', 'RX_1']);
  expect(() => resolveAssessment(migrated, migrated.assessments[1])).toThrow('重複');
  const updated = { ...migrated, revisions: [revision, { ...next, updatedAt: '2026-12-02T02:00:00Z' }] };
  expect(resolveAssessment(updated, updated.assessments[0]).selected).toEqual(['RX_1/r2']);
  expect(assessment.selected).toEqual(['RX_1/r1']);
});

test('index changes append immutable revisions and rejects replay and conflicting medicine IDs', () => {
  const ref = { revisionId: 'r1', taxonomyVersion: 'dict-v1', sha256: 'a'.repeat(64), updatedAt: date };
  const proposal = { schemaVersion: 1 as const, baseSha256: 'b'.repeat(64), cases: [{ id: 'RX_1', active: true, revision: ref }] };
  const index: LibraryIndex = { schemaVersion: 1, cases: {}, medicineCatalogs: [] };
  const published = mergeLibraryIndex(index, proposal);
  expect(published.cases.RX_1).toEqual({ active: true, current: 'r1', history: [ref] });
  expect(() => mergeLibraryIndex(published, proposal)).toThrow('不可覆寫');
  const original = { id: 'MED1', genericName: 'Example', strength: '10 mg', dosageFormId: 'TAB' };
  const medicines = { medicines: [original], brands: {} };
  expect(() => mergeLibraryMedicines(medicines, { medicines: [{ ...original, strength: '20 mg' }], brands: {} })).toThrow('資料衝突');
});
