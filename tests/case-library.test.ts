import { strFromU8, unzipSync } from 'fflate';
import { expect, test } from 'vitest';
import { applyCaseUpdate, latestCases, migrateBank, resolveAssessment } from '../src/case-bank/latest';
import { blankBank, revisionKey, type Dictionary, type Revision } from '../src/case-bank/model';
import { emptyMedicines, libraryRoot, mergeLibraryIndex, mergeLibraryMedicines, packageLibrary, revisionPath, type LibraryIndex, type LibraryProposal } from '../src/case-bank/library';

import { fileHash } from '../src/case-bank/publication';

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

test('timestamp ties are deterministic, with published copies canonical for the same revision', () => {
  const published = { ...revision, stage: 'published' as const };
  for (const rows of [[published, revision, next], [next, revision, published], [revision, published, next]]) {
    expect(latestCases(rows).get(revision.caseId)).toBe(next);
  }
  expect(latestCases([published, { ...revision, updatedAt: '2026-12-02T02:00:00.000Z' }]).get(revision.caseId)).toBe(published);
  expect(latestCases([next, { ...next, revisionId: 'r0' }]).get(revision.caseId)).toBe(next);
});

test('case and medicine packages validate the selected revisions and preserve published history', async () => {
  const dictionary: Dictionary = { schemaVersion: 1, version: 'dict-v1', indications: [],
    drugClasses: [{ id: 'BASIC', label: 'Basic', status: 'active' }] };
  const context: Parameters<typeof packageLibrary>[4] = {
    index: { schemaVersion: 2, codes: {} }, teaching: { schemaVersion: 1, codes: {} },
    dictionaries: new Map([[dictionary.version, dictionary]]),
  };
  const medicines = ['MED1', 'MED2'].map((id) => ({ id, genericName: id, strength: '10 mg',
    dosageFormId: 'tablet', indicationIds: [], drugClassId: 'BASIC', pregnancyStatus: 'allowed' as const }));
  const bank = { ...blankBank, medicines, revisions: [revision] };
  const index: LibraryIndex = { schemaVersion: 1, cases: {}, medicineCatalogs: [] };
  async function open(result: Awaited<ReturnType<typeof packageLibrary>>) {
    const files = unzipSync(result.bytes);
    const proposal = JSON.parse(strFromU8(files['library-proposal.json'])) as LibraryProposal;
    const { files: manifest } = JSON.parse(strFromU8(files['release.json']));
    for (const { path, sha256 } of manifest) expect(await fileHash(new Uint8Array(files[path]))).toBe(sha256);
    return { files, proposal };
  }
  const initial = await open(await packageLibrary(bank, [revision.caseId], index, emptyMedicines, context));
  expect(initial.proposal.cases.map(({ id }) => id)).toEqual([revision.caseId]);
  expect(initial.files[libraryRoot + revisionPath(revision.caseId, revision.revisionId)]).toBeDefined();
  const medsOnly = await open(await packageLibrary(bank, [], index, emptyMedicines, context));
  expect(medsOnly.proposal.cases).toEqual([]);
  expect(medsOnly.proposal.medicineCatalog).toBeDefined();
  expect(Object.keys(medsOnly.files).some((path) => path.includes('/revisions/'))).toBe(false);

  const publishedIndex = mergeLibraryIndex(index, initial.proposal);
  const published = { ...revision, stage: 'published' as const };
  const current = { ...bank, revisions: [published] };
  const official = { ...bank, index: publishedIndex, published: [published] };
  await expect(packageLibrary(current, [revision.caseId], publishedIndex, official, context)).rejects.toThrow('案例內容與狀態無變更');
  await expect(packageLibrary({ ...current, revisions: [published, { ...next, question: revision.question }] },
    [revision.caseId], publishedIndex, official, context)).rejects.toThrow('案例內容與狀態無變更');
  await expect(packageLibrary(current, [], publishedIndex, official, context)).rejects.toThrow('沒有可發布');
  await expect(packageLibrary(bank, [revision.caseId], publishedIndex, official, context)).rejects.toThrow('無法核對');

  const changed = await open(await packageLibrary({ ...current, revisions: [published, next] },
    [revision.caseId], publishedIndex, official, context));
  expect(changed.proposal.medicineCatalog).toBeUndefined();
  const updated = mergeLibraryIndex(publishedIndex, changed.proposal);
  expect(updated.cases[revision.caseId].current).toBe(next.revisionId);
  expect(updated.cases[revision.caseId].history.map(({ revisionId }) => revisionId)).toEqual([revision.revisionId, next.revisionId]);
  expect(() => mergeLibraryIndex(updated, changed.proposal)).toThrow('不可覆寫');
});
