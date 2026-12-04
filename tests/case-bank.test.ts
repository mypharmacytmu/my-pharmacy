import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/node';
import { expect, test } from 'vitest';
import { blankBank, revisionKey, validateBackup, validateDictionary } from '../src/case-bank/model';
import { packageAssessment, prepareAssessment } from '../src/case-bank/publication';
import { inspectWorkbook, type Sheet } from '../src/case-bank/workbook';
import { validateSimulationIndex } from '../src/simulation/validation';
import { validateIndex } from '../src/teaching';
import { assessmentPublicationPayload } from '../src/google/publication-converter';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const dictionary = validateDictionary(read('public/simulation/taxonomies/case-bank-taxonomy-v1.json'));
const teaching = validateIndex(read('public/teaching/index.json'));
const index = validateSimulationIndex(read('public/simulation/index.json'), teaching);
const catalog = { teaching, index };
const workbook = 'docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx';

async function full() {
  const sheets = await readWorkbook(workbook);
  const result = inspectWorkbook(sheets, 'full', dictionary, blankBank);
  expect(result.issues).toEqual([]);
  if (!result.next) throw new Error('Fixture rejected');
  return { ...result.next, revisions: result.next.revisions.map((item) => ({ ...item, review: '已核准' as const })) };
}

test('workbook round-trip keeps fixed teacher order and existing individual settings separate', async () => {
  const bank = await full();
  const draft = bank.assessments[0];
  const release = prepareAssessment(bank, draft, dictionary, catalog);
  expect(release.publication.schedule.caseIds).toEqual(['OTC_DEMO_01', 'RX_DEMO_01']);
  expect(release.publication.edition.rulesVersion).toBe('phase2a-2');
  expect(release.publication.edition.cases[1]).toHaveProperty('answerMedicineIds', ['A10BA02']);
  expect(release.dialogue.personalSourceVersion).toBe('');
  const picturedMedicine = release.publication.edition.pharmacy.medicines[0];
  const cloud = await assessmentPublicationPayload(release, new Map([[picturedMedicine.id, 'https://lh3.googleusercontent.com/d/test-image']]));
  const picturedRow = cloud.immutableRows.assessment_medicines.find((row) => row[1] === picturedMedicine.id);
  expect(picturedRow?.[9]).toBe('https://lh3.googleusercontent.com/d/test-image');
  const files = unzipSync(await packageAssessment(bank, draft, dictionary, catalog));
  expect(JSON.parse(strFromU8(files['index-proposal.json']))).toEqual({
    code: 'RX2501', entry: { active: true, manifest: 'versions/rx-multiple-teacher-v1.json' },
  });
  expect(Object.keys(files).some((path) => ['personal.json', 'simulation/dialogue.json', 'simulation/index.json']
    .some((name) => path.endsWith(name)))).toBe(false);
  expect(validateBackup(JSON.parse(JSON.stringify(bank)), dictionary)).toEqual(JSON.parse(JSON.stringify(bank)));
});

test('incremental workbook prevents silent collisions and reports each categorized row error', async () => {
  const original = (await readWorkbook(workbook)).slice(0, 2) as Sheet[];
  const first = inspectWorkbook(original, 'incremental', dictionary, blankBank);
  expect(first.next).toMatchObject({ assessments: [], revisions: [{ caseId: 'OTC_DEMO_01' }, { caseId: 'RX_DEMO_01' }] });
  const bank = first.next!;
  const duplicate = inspectWorkbook(original, 'incremental', dictionary, bank);
  expect(duplicate.issues.filter(({ kind }) => kind === 'duplicate')).toHaveLength(2);
  expect(duplicate.next).toBeUndefined();
  const revisions = inspectWorkbook(original, 'incremental', dictionary, bank, { createRevisions: true });
  expect(new Set(revisions.next!.revisions.map(revisionKey)).size).toBe(4);
  original[0].data[1][14] = null;
  original[0].data[1][9] = 'UnknownClass';
  original[0].data[2][12] = 'unknown-medicine';
  const errors = inspectWorkbook(original, 'incremental', dictionary, blankBank);
  expect(errors.issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ row: 2, field: '案例標題', kind: 'format' }),
    expect.objectContaining({ row: 2, field: 'OTC 過敏分類', kind: 'taxonomy' }),
    expect.objectContaining({ row: 3, field: 'RX 正確藥品', kind: 'medicine' }),
  ]));
  expect(errors.next).toBeUndefined();
});

test('published code, incomplete stock and inactive revisions are rejected without mutating a snapshot', async () => {
  const bank = await full();
  const draft = bank.assessments[0];
  const first = prepareAssessment(bank, draft, dictionary, catalog);
  const sharedCases = prepareAssessment(bank, { ...draft, code: 'RX2502', version: 'second-version' }, dictionary, catalog);
  expect(sharedCases.revisions.map(revisionKey)).toEqual(first.revisions.map(revisionKey));
  expect(() => prepareAssessment(bank, { ...draft, code: 'DEMO31' }, dictionary, catalog)).toThrow('已使用');
  expect(() => prepareAssessment(bank, { ...draft, racks: draft.racks.filter(({ rackId }) => rackId !== 'RX-01') }, dictionary, catalog))
    .toThrow(expect.objectContaining({ caseId: 'RX_DEMO_01', medicineIds: ['A10BA02'] }));
  expect(() => prepareAssessment({ ...bank, inactiveKeys: [draft.selected[0]] }, draft, dictionary, catalog)).toThrow('已停用');
  const copy = { ...bank.revisions[0], question: { ...bank.revisions[0].question, title: '另一修訂' }, revisionId: 'r2' };
  const another = prepareAssessment({ ...bank, revisions: [...bank.revisions, copy] },
    { ...draft, version: 'new-version', code: 'RX2503', selected: [revisionKey(copy), draft.selected[1]] }, dictionary, catalog);
  expect(another.publication.edition.cases[0].title).toBe('另一修訂');
  expect(first.publication.edition.cases[0].title).not.toBe('另一修訂');
  expect(index.codes.DEMO31.manifest).toBe('versions/demo-teacher-v1.json');
});

test('taxonomy rejects aliases and mixed-case ID collisions', () => {
  const item = dictionary.indications[0];
  expect(() => validateDictionary({ ...dictionary, indications: [item,
    { ...item, id: item.id.toLowerCase(), label: '另一名稱' }] })).toThrow('重複');
  expect(() => validateDictionary({ ...dictionary, indications: [item, { ...item, id: 'OTHER' }] })).toThrow('重複');
});

test('a new dictionary version retains readable drafts with the previous pinned taxonomy', async () => {
  const bank = await full();
  const newer = { ...dictionary, version: 'case-bank-taxonomy-v2' };
  const registry = new Map([[dictionary.version, dictionary], [newer.version, newer]]);
  expect(validateBackup(bank, newer, [], registry).revisions[0].taxonomyVersion).toBe(dictionary.version);
  expect(() => prepareAssessment(bank, bank.assessments[0], newer, catalog)).toThrow('不相容');
});
