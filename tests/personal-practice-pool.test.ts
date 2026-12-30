import { describe, expect, test, vi } from 'vitest';
import { blankBank, type Bank, type Revision } from '../src/case-bank/model';
import { latestCases, personalPracticeCaseIds, setCasePracticeModes } from '../src/case-bank/latest';
import { buildPersonalPracticePayload, publishPersonalPracticeSnapshotAtomically, type PersonalPracticePayload } from '../src/google/personal-practice-pool';
import { matchDriveMedicineImages, type DriveMedicineImageFile } from '../src/google/drive';

const otc = (id: string, allow = true) => ({
  id, kind: 'otc' as const, title: id, prompt: '需要止痛', explanation: '頭痛可使用止痛藥', targetSeconds: 60,
  allowPersonalPractice: allow, requiredIndicationIds: ['PAIN'], allergyDrugClassIds: [], pregnancy: 'no' as const, maxDistinctMedicines: 1,
});
const rx = (id: string) => ({
  id, kind: 'prescription' as const, title: id, prompt: 'Metformin 500mg', explanation: '依處方取藥', targetSeconds: 60,
  allowPersonalPractice: true, answerMedicineId: 'A10BA02',
});
const rev = (caseId: string, question: Revision['question'], status: Revision['status'] = 'active'): Revision => ({
  caseId, revisionId: `${caseId}-r1`, question, status, stage: 'draft', taxonomyVersion: 'tax-1',
  createdAt: '2026-12-07T00:00:00.000Z', updatedAt: '2026-12-07T00:00:00.000Z',
});
const bank: Bank = {
  ...blankBank, updatedAt: '2026-12-07T00:00:00.000Z',
  medicines: [
    { id: 'PAINMED', genericName: 'Paracetamol', strength: '500mg', dosageFormId: 'tablet', drugClassId: 'CLS_BASIC', indicationIds: ['PAIN'], pregnancyStatus: 'allowed' },
    { id: 'A10BA02', genericName: 'Metformin', strength: '500mg', dosageFormId: 'tablet', drugClassId: 'CLS_BASIC', indicationIds: ['T2DM'], pregnancyStatus: 'allowed' },
  ],
  dictionaryDraft: { baseVersion: '', dictionary: { schemaVersion: 1, version: 'tax-1',
    indications: [{ id: 'PAIN', label: '疼痛', status: 'active' }, { id: 'T2DM', label: '糖尿病', status: 'active' }],
    drugClasses: [{ id: 'CLS_BASIC', label: '基本分類', status: 'active' }] } },
  revisions: [rev('OTC_DRAFT', otc('OTC_DRAFT')), rev('RX_DRAFT', rx('RX_DRAFT')),
    rev('OTC_OFF', otc('OTC_OFF', false)), rev('OTC_INACTIVE', otc('OTC_INACTIVE'))],
  caseStatus: { OTC_INACTIVE: 'inactive' },
};

describe('personal-practice public pool', () => {
  test('automatically includes active checked drafts, ignores stage, and excludes inactive or unchecked cases', async () => {
    const payload = await buildPersonalPracticePayload(bank, 'source-generation-1');
    const cases = payload.rows.personal_practice_cases;
    expect(cases.map((row) => row[1])).toEqual(['OTC_DRAFT', 'RX_DRAFT']);
    expect(personalPracticeCaseIds(bank)).toEqual(['OTC_DRAFT', 'RX_DRAFT']);
    expect(JSON.parse(String(cases[1][9]))).toEqual({ answerMedicineIds: ['A10BA02'] });
    expect(payload.caseCount).toBe(2);
    expect(payload.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test('reports the case and missing reference instead of publishing a broken answer', async () => {
    const broken = { ...bank, revisions: [rev('RX_BROKEN', { ...rx('RX_BROKEN'), answerMedicineId: 'NO_SUCH_MED' })] };
    await expect(buildPersonalPracticePayload(broken, 'source-generation-2')).rejects.toThrow(/案例 RX_BROKEN.*NO_SUCH_MED/);
  });

  test('reports a case and exact medicine classification field when OTC scoring data is missing', async () => {
    const broken = { ...bank, medicines: bank.medicines.map((medicine) => medicine.id === 'PAINMED'
      ? { ...medicine, pregnancyStatus: undefined } : medicine) };
    await expect(buildPersonalPracticePayload(broken, 'source-generation-missing-data'))
      .rejects.toThrow(/案例 OTC_DRAFT 判分藥品 PAINMED 缺少欄位 pregnancy_status/);
  });

  test('a staging or readback failure never activates a new pool version', async () => {
    const payload: PersonalPracticePayload = await buildPersonalPracticePayload(bank, 'source-generation-3');
    const activated = vi.fn(async () => {});
    const store = {
      writeRows: vi.fn(async () => {}),
      verifyRows: vi.fn(async () => { throw new Error('readback mismatch'); }),
      activate: activated,
      verifyActive: vi.fn(async () => {}),
    };
    await expect(publishPersonalPracticeSnapshotAtomically(store, payload)).rejects.toThrow('readback mismatch');
    expect(store.writeRows).toHaveBeenCalledOnce();
    expect(store.verifyRows).toHaveBeenCalledOnce();
    expect(activated).not.toHaveBeenCalled();
  });
});

describe('Drive image filename matching', () => {
  const file = (id: string, name: string, modifiedTime: string, mimeType = 'image/webp', size = '100') => ({ id, name, modifiedTime, mimeType, size });
  const ids = new Set(['A10BA02', 'RX_MED_2']);
  test('matches medicine IDs exactly and chooses the latest supported image per ID', () => {
    const files: DriveMedicineImageFile[] = [
      file('old', 'case-A10BA02-00000000-0000-0000-0000-000000000001.webp', '2026-12-01T00:00:00Z'),
      file('new', 'case-A10BA02-00000000-0000-0000-0000-000000000002', '2026-12-02T00:00:00Z'),
      file('rx', 'case-RX_MED_2-00000000-0000-0000-0000-000000000003.jpg', '2026-12-03T00:00:00Z', 'image/jpeg'),
    ];
    const result = matchDriveMedicineImages(files, ids);
    expect(result.latest.get('A10BA02')?.id).toBe('new');
    expect(result.latest.get('RX_MED_2')?.id).toBe('rx');
    expect(result.issues).toContainEqual({ fileName: files[0].name, reason: `同藥品有較新圖片；目前採用 ${files[1].name}` });
  });

  test('reports malformed names, missing medicine IDs, non-images, and unsupported formats', () => {
    const files: DriveMedicineImageFile[] = [
      file('bad-name', 'package.webp', '2026-12-01T00:00:00Z'),
      file('unknown', 'case-NOT_IN_CATALOG-00000000-0000-0000-0000-000000000004.png', '2026-12-01T00:00:00Z'),
      file('doc', 'notes.pdf', '2026-12-01T00:00:00Z', 'application/pdf'),
      file('gif', 'case-A10BA02-00000000-0000-0000-0000-000000000005.gif', '2026-12-01T00:00:00Z', 'image/gif'),
    ];
    const result = matchDriveMedicineImages(files, ids);
    expect(result.latest.size).toBe(0);
    expect(result.issues.map(({ reason }) => reason)).toEqual(expect.arrayContaining([
      expect.stringContaining('檔名不符合'), expect.stringContaining('找不到有效 medicine_id'),
      expect.stringContaining('不是圖片檔'), expect.stringContaining('不支援的圖片格式'),
    ]));
  });
});

test('shared and exam-only classifications route correctly into the automatic pool', async () => {
  const eligible = { ...bank, revisions: [
    rev('SHARED', { ...otc('SHARED'), teaching: { modes: ['random-practice', 'personal-assessment'], diseaseTopic: '疼痛', difficulty: '中階', teachingCodes: ['AN2026'] } }),
    rev('EXAM', { ...otc('EXAM', false), teaching: { modes: ['teacher-assessment'], diseaseTopic: '疼痛', difficulty: '進階', teachingCodes: ['AN2026'] } }),
  ] };
  const payload = await buildPersonalPracticePayload(eligible, 'mode-pool');
  expect(personalPracticeCaseIds(eligible)).toEqual(['SHARED']);
  expect(payload.rows.personal_practice_cases.map((row) => row[1])).toEqual(['SHARED']);
  expect(JSON.parse(String(payload.rows.personal_practice_cases[0][9])).teaching.modes).toEqual(['random-practice', 'personal-assessment']);
});

test('sync resolves medicines in the verified published dictionary without removing indication IDs or changing case pins', async () => {
  const draft = bank.dictionaryDraft!.dictionary;
  const published = { ...draft, version: 'tax-2', indications: [...draft.indications,
    { id: 'NASAL', label: '鼻部症狀', status: 'active' as const }] };
  const mixed = { ...bank, medicines: [...bank.medicines, {
    ...bank.medicines[0], id: 'CC2026-1', indicationIds: ['NASAL', 'PAIN'],
  }], revisions: [...bank.revisions, { ...rev('OTC_NEW', { ...otc('OTC_NEW'), requiredIndicationIds: ['NASAL'] }), taxonomyVersion: 'tax-2' }] };
  await expect(buildPersonalPracticePayload(mixed, 'mixed')).rejects.toThrow(/tax-2/);
  const result = await buildPersonalPracticePayload(mixed, 'mixed', new Map(), new Map([['tax-2', published]]));
  expect(result.taxonomyVersion).toBe('practice-taxonomy-mixed');
  expect(result.rows.personal_practice_taxonomy).toContainEqual(['practice-mixed', 'indication', 'NASAL', '鼻部症狀']);
  expect(JSON.parse(String(result.rows.personal_practice_medicines.find((row) => row[1] === 'CC2026-1')![6]))).toEqual(['NASAL', 'PAIN']);
  expect(result.rows.personal_practice_cases.map((row) => row[1])).toContain('OTC_NEW');
  expect(mixed.revisions.at(-1)?.taxonomyVersion).toBe('tax-2');
});

test('unknown IDs and wrong classification kinds still prevent activation, with exact offending IDs', async () => {
  const broken = { ...bank, medicines: [...bank.medicines, {
    ...bank.medicines[0], id: 'AR2026-7', indicationIds: ['NASAL_UNKNOWN', 'CLS_BASIC'],
  }] };
  await expect(buildPersonalPracticePayload(broken, 'missing')).rejects.toThrow(/AR2026-7.*indication_ids_json.*NASAL_UNKNOWN、CLS_BASIC/);
});

test('an indication from another registered dictionary cannot silently repair an invalid case pin', async () => {
  const draft = bank.dictionaryDraft!.dictionary;
  const published = { ...draft, version: 'tax-2', indications: [...draft.indications,
    { id: 'NEW_ID', label: '新分類', status: 'active' as const }] };
  const broken = { ...bank, revisions: [rev('BAD_PIN', { ...otc('BAD_PIN'), requiredIndicationIds: ['NEW_ID'] })] };
  await expect(buildPersonalPracticePayload(broken, 'case-pin', new Map(), new Map([['tax-2', published]])))
    .rejects.toThrow(/BAD_PIN.*NEW_ID.*案例的字典版本/);
});

test('bulk teacher-only update preserves original case content, historical snapshots and all unrelated cases', async () => {
  const ids = ['OTC001', 'OTC002', 'OTC003', 'OTC013', 'OTC023'];
  const older = ids.map((id) => ({ ...rev(id, otc(id)), stage: 'published' as const }));
  const source = { ...bank, revisions: [...bank.revisions, ...older] };
  let i = 0;
  const updated = setCasePracticeModes(source, [], ids, ['teacher-assessment'], '2026-12-30T00:00:00.000Z', () => 'new-' + ++i);
  const latest = latestCases(updated.revisions);
  for (const old of older) {
    const current = latest.get(old.caseId)!;
    expect(current.question).toEqual({ ...old.question, allowPersonalPractice: false, teaching: {
      modes: ['teacher-assessment'], difficulty: '', diseaseTopic: '', teachingCodes: [],
    } });
    expect(current.taxonomyVersion).toBe(old.taxonomyVersion);
    expect(updated.revisions).toContain(old);
  }
  expect(personalPracticeCaseIds(updated)).toEqual(personalPracticeCaseIds(bank));
  expect((await buildPersonalPracticePayload(updated, 'teacher-only')).rows.personal_practice_cases.map((row) => row[1]))
    .toEqual(['OTC_DRAFT', 'RX_DRAFT']);
  expect(() => setCasePracticeModes(source, [], [...ids, 'UNKNOWN'], ['teacher-assessment'], '2026-12-30T00:00:00.000Z'))
    .toThrow('UNKNOWN');
  expect(source.revisions).toContain(older[0]);
});
