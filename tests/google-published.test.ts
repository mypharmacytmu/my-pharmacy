import { expect, test, vi } from 'vitest';
import { PublicSheetsRepository, sheetsTeacherReader } from '../src/google/published';
import * as published from '../src/google/published';
import { loadPatientDialogue } from '../src/operation/data';
import type { GoogleCloudConfig } from '../src/google/config';

const config: GoogleCloudConfig = { schemaVersion: 1, environment: 'production', oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk',
  privateSpreadsheetId: 'private_12345', publicSpreadsheetId: 'public_123456', imageFolderId: 'images_123456',
  backupFolderId: 'backups_12345', teacherAllowlist: ['teacher@example.edu'] };
const range = (name: string, headers: string[], rows: unknown[][]) => ({ range: `${name}!A1:Z`, values: [headers, ...rows] });

test('one batchGet reconstructs and caches a complete published assessment', async () => {
  const batchGet = vi.fn(async (_ranges: readonly string[]) => ({ valueRanges: [
    range('publication_index', ['content_type', 'code', 'active', 'version_id', 'published_at', 'sha256'], [['assessment', 'CLASS1', true, 'v1', '2026-12-03', 'hash'], ['teaching', 'PACK01', true, 'old', '', ''], ['teaching', 'PACK01', true, 'new', '', ''], ['teaching', 'PACK02', true, 'disabled', '', ''], ['teaching', 'PACK02', false, 'disabled', '', '']] ),
    range('assessment_versions', ['version_id', 'name', 'rules_version', 'schedule_kind', 'schedule_json', 'taxonomy_version', 'pharmacy_version_id', 'published_at', 'sha256'], [['v1', '課堂練習', 'phase2a-2', 'fixed', '{"entryMode":"teacher-assessment"}', 'tax-v1', 'p1', '2026-12-03', 'hash']]),
    range('assessment_cases', ['version_id', 'position', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'answer_json'], [['v1', 0, 'RX1', 'r1', 'prescription', 'RX', 'Pick', 'Why', 60, false, '{"answerMedicineIds":["MED1"],"teaching":{"modes":["teacher-assessment"],"diseaseTopic":"糖尿病","difficulty":"中階","teachingCodes":[]}}']]),
    range('assessment_dialogues', ['version_id', 'case_id', 'patient_name', 'speech'], [['v1', 'RX1', '王先生', '您好']]),
    range('assessment_medicines', ['version_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'brand_name', 'image_url'], [
      ['v1', 'MED1', 'Drug', '1 mg', 'tablet', 'CLASS', '[]', 'allowed', 'Brand', 'https://lh3.googleusercontent.com/d/file123'],
      ['v1', 'MED2', 'Legacy drug', '2 mg', 'tablet', '', '[]', '', '', ''],
      ['v2', 'MED1', 'Drug', '1 mg', 'tablet', 'CLASS', '[]', 'allowed', 'Other brand', ''],
    ]),
    range('assessment_slots', ['version_id', 'rack_id', 'slot_index', 'medicine_id', 'selectable'], [['v1', 'RX-01', 0, 'MED1', true]]),
    range('assessment_taxonomy', ['version_id', 'kind', 'term_id', 'label'], [['v1', 'drug_class', 'CLASS', 'Class']]),
    range('teaching_versions', ['version_id', 'title', 'published_at', 'sha256'], []),
    range('teaching_medicines', ['version_id', 'position', 'generic_name', 'strength', 'dosage_form_id', 'brand', 'image_url'], [
      ['old', 0, 'Drug', '1 mg', 'tablet', 'Brand', 'images/old.webp'],
      ['new', 0, 'Drug', '1 mg', 'tablet', 'Brand', 'teaching/images/new.webp'],
      ['disabled', 0, 'Drug', '1 mg', 'tablet', 'Brand', 'images/disabled.webp'],
    ]),
  ] }));
  const repository = new PublicSheetsRepository(config, { batchGet } as never);
  expect((await repository.simulationIndex()).codes.CLASS1.active).toBe(true);
  const publication = await repository.assessment('v1');
  expect(publication.entryMode).toBe('teacher-assessment');
  expect(publication.edition.cases[0]).toMatchObject({ id: 'RX1', answerMedicineIds: ['MED1'], teaching: { modes: ['teacher-assessment'], diseaseTopic: '糖尿病', difficulty: '中階' } });
  expect(publication.edition.pharmacy.medicines[0]).toMatchObject({ id: 'MED1', image: 'https://lh3.googleusercontent.com/d/file123' });
  expect(publication.edition.pharmacy.medicines[1]).not.toHaveProperty('image');
  expect(await repository.dialogue('v1')).toEqual({ RX1: { name: '王先生', speech: '您好' } });
  expect(await repository.teacherBrands('v1')).toEqual({ MED1: 'Brand' });
  expect(await repository.teacherBrands('v2')).toEqual({ MED1: 'Other brand' });
  expect(await repository.teacherBrands('missing')).toEqual({});
  expect(await repository.teachingPhotoCandidates()).toEqual([{ genericName: 'Drug', strength: '1 mg', dosageFormId: 'tablet', brand: 'Brand', image: 'teaching/images/new.webp' }]);
  const mock = vi.spyOn(published, 'publicSheetsRepository').mockResolvedValue(repository);
  try {
    expect(await loadPatientDialogue('teacher', 'v1', new AbortController().signal)).toMatchObject({
      teacherVersion: 'v1', teacherBrands: { MED1: 'Brand' }, cases: { RX1: { name: '王先生', speech: '您好' } },
    });
    expect(await loadPatientDialogue('personal-assessment', 'v1', new AbortController().signal)).toMatchObject({ teacherBrands: {} });
  } finally { mock.mockRestore(); }
  expect(batchGet).toHaveBeenCalledTimes(1);
  expect(batchGet.mock.calls[0][0]).toHaveLength(9);
});

test('personal practice reader loads the latest automatic pool without stage gating', async () => {
  const batchGet = vi.fn(async (_ranges: readonly string[]) => ({ valueRanges: [
    range('personal_practice_index', ['version_id', 'source_generation', 'source_updated_at', 'taxonomy_version', 'published_at', 'sha256', 'case_count', 'medicine_count'],
      [['practice-generation-1', 'generation-1', '2026-12-07', 'tax-v1', '2026-12-07', 'hash', 1, 1]]),
    range('personal_practice_cases', ['version_id', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'answer_json'],
      [['practice-generation-1', 'OTC_DRAFT', 'r1', 'otc', '頭痛', '買止痛藥', '解析', 60, true,
        '{"requiredIndicationIds":["PAIN"],"allergyDrugClassIds":[],"pregnancy":"no","maxDistinctMedicines":1}']]),
    range('personal_practice_dialogues', ['version_id', 'case_id', 'patient_name', 'speech'],
      [['practice-generation-1', 'OTC_DRAFT', '王小姐', '我頭痛']]),
    range('personal_practice_medicines', ['version_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'image_url'],
      [['practice-generation-1', 'PAINMED', 'Drug', '500mg', 'tablet', 'CLS_BASIC', '["PAIN"]', 'allowed', 'https://lh3.googleusercontent.com/d/file123']]),
    range('personal_practice_taxonomy', ['version_id', 'kind', 'term_id', 'label'],
      [['practice-generation-1', 'indication', 'PAIN', '疼痛'], ['practice-generation-1', 'drug_class', 'CLS_BASIC', '基本分類']]),
  ] }));
  const repository = new PublicSheetsRepository(config, { batchGet } as never);
  const pool = await repository.personalPractice();
  expect(pool?.config.eligibleCaseIds).toEqual(['OTC_DRAFT']);
  expect(pool?.source.cases[0]).toMatchObject({ id: 'OTC_DRAFT', kind: 'otc', allowPersonalPractice: true });
  expect(pool?.source.medicines[0]).toMatchObject({ id: 'PAINMED', image: 'https://lh3.googleusercontent.com/d/file123' });
  expect(pool?.dialogues).toEqual({ OTC_DRAFT: { name: '王小姐', speech: '我頭痛' } });
  expect(pool?.bindings).toEqual([{ identity: { genericName: 'Drug', strength: '500mg', dosageFormId: 'tablet' }, teachingMedicineId: 'PAINMED' }]);
  expect(batchGet.mock.calls[0][0]).toEqual([
    'personal_practice_index!A:H', 'personal_practice_cases!A:J', 'personal_practice_dialogues!A:D',
    'personal_practice_medicines!A:I', 'personal_practice_taxonomy!A:D',
  ]);
});

test('current public dictionary is read from the indexed immutable version', async () => {
  const dictionary = { schemaVersion: 1, version: 'taxonomy-v2',
    indications: [{ id: 'NAUSEA', label: '噁心', status: 'active' }],
    drugClasses: [{ id: 'NSAID', label: '非類固醇消炎藥', status: 'active' }] };
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(dictionary))))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const batchGet = vi.fn(async (ranges: readonly string[]) => ({ valueRanges: ranges[0].startsWith('publication_index') ? [
    range('publication_index', ['content_type', 'code', 'active', 'version_id', 'published_at', 'sha256'],
      [['taxonomy', 'CURRENT', true, 'taxonomy-v2', '2026-12-08', hash]]),
    ...Array.from({ length: 8 }, (_, index) => range(`unused-${index}`, [], [])),
  ] : [
    range('taxonomy_versions', ['version_id', 'base_version', 'published_at', 'sha256', 'indication_count', 'drug_class_count'],
      [['taxonomy-v2', 'taxonomy-v1', '2026-12-08', hash, 1, 1]]),
    range('taxonomy_terms', ['version_id', 'kind', 'term_id', 'label', 'status'], [
      ['taxonomy-v2', 'indication', 'NAUSEA', '噁心', 'active'],
      ['taxonomy-v2', 'drug_class', 'NSAID', '非類固醇消炎藥', 'active'],
    ]),
  ] }));
  const repository = new PublicSheetsRepository(config, { batchGet } as never);
  await expect(repository.publishedDictionary()).resolves.toMatchObject({ version: 'taxonomy-v2',
    indications: [{ id: 'NAUSEA', label: '噁心', status: 'active' }] });
  expect(batchGet).toHaveBeenCalledTimes(2);
});

test('latest slot design for a code overlays newly loaded student sessions without changing assessment snapshots', async () => {
  const medicine = { id: 'MED2', genericName: 'New drug', strength: '10 mg', dosageFormId: 'tablet', drugClassId: 'CLASS' };
  const racks = [{ rackId: 'RX-01', placements: [{ slotIndex: 3, medicineId: 'MED2', selectable: true }] }];
  const code = 'CLASS1';
  const slotVersion = 'slots-class1-fixture';
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify({ code, medicines: [medicine], racks }))))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const batchGet = vi.fn(async (ranges: readonly string[]) => ranges[0] === 'slot_design_versions!A:F'
    ? { valueRanges: [range('slot_design_versions', ['version_id', 'code', 'published_at', 'sha256', 'medicines_json', 'racks_json'],
      [[slotVersion, code, '2026-12-09T00:00:00.000Z', sha, JSON.stringify([medicine]), JSON.stringify(racks)]])] }
    : { valueRanges: [
      range('publication_index', ['content_type', 'code', 'active', 'version_id', 'published_at', 'sha256'], [
        ['assessment', code, true, 'v1', '2026-12-03', 'assessment-hash'],
        ['slot_design', code, true, slotVersion, '2026-12-09T00:00:00.000Z', sha],
      ]),
      range('assessment_versions', ['version_id', 'name', 'rules_version', 'schedule_kind', 'schedule_json', 'taxonomy_version', 'pharmacy_version_id', 'published_at', 'sha256'],
        [['v1', 'Class', 'phase2a-2', 'fixed', '{}', 'tax-v1', 'p1', '2026-12-03', 'hash']]),
      range('assessment_cases', ['version_id', 'position', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'answer_json'], []),
      range('assessment_dialogues', ['version_id', 'case_id', 'patient_name', 'speech'], []),
      range('assessment_medicines', ['version_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'brand_name', 'image_url'], []),
      range('assessment_slots', ['version_id', 'rack_id', 'slot_index', 'medicine_id', 'selectable'], [['v1', 'OTC-01', 0, 'OLD', true]]),
      range('assessment_taxonomy', ['version_id', 'kind', 'term_id', 'label'], []),
      range('teaching_versions', ['version_id', 'title', 'published_at', 'sha256'], []),
      range('teaching_medicines', ['version_id', 'position'], []),
    ] });
  const repository = new PublicSheetsRepository(config, { batchGet } as never);
  const reader = sheetsTeacherReader(repository, async () => ({}));
  const current = await reader.readManifest('versions/v1.json', code) as { edition: { pharmacy: { medicines: { id: string }[]; racks: typeof racks } } };
  expect(current.edition.pharmacy.racks).toEqual(racks);
  expect(current.edition.pharmacy.medicines.map(({ id }) => id)).toEqual(['MED2']);
  const historical = await repository.assessment('v1');
  expect(historical.edition.pharmacy.racks).toEqual([{ rackId: 'OTC-01', placements: [{ slotIndex: 0, medicineId: 'OLD', selectable: true }] }]);
});

test('dictionary registry keeps historical activated versions and ignores staged-only dictionary versions', async () => {
  const old = { schemaVersion: 1, version: 'taxonomy-old', indications: [{ id: 'PAIN', label: '疼痛', status: 'active' }], drugClasses: [] };
  const current = { ...old, version: 'taxonomy-new', indications: [...old.indications, { id: 'COUGH', label: '咳嗽', status: 'active' }] };
  const digest = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const [oldHash, newHash] = await Promise.all([digest(old), digest(current)]);
  const batchGet = vi.fn(async (ranges: readonly string[]) => ({ valueRanges: ranges[0].startsWith('publication_index') ? [
    range('publication_index', ['content_type', 'code', 'active', 'version_id', 'published_at', 'sha256'],
      [['taxonomy', 'CURRENT', true, old.version, '2026-12-01', oldHash], ['taxonomy', 'CURRENT', true, current.version, '2026-12-02', newHash]]),
    ...Array.from({ length: 8 }, (_, index) => range(`unused-${index}`, [], [])),
  ] : [
    range('taxonomy_versions', ['version_id', 'base_version', 'published_at', 'sha256', 'indication_count', 'drug_class_count'],
      [[old.version, 'base', '2026-12-01', oldHash, 1, 0], [current.version, old.version, '2026-12-02', newHash, 2, 0],
        ['staged-only', old.version, '2026-12-03', 'not-activated', 0, 0]]),
    range('taxonomy_terms', ['version_id', 'kind', 'term_id', 'label', 'status'], [old, current].flatMap((dictionary) =>
      dictionary.indications.map(({ id, label, status }) => [dictionary.version, 'indication', id, label, status]))),
  ] }));
  const repository = new PublicSheetsRepository(config, { batchGet } as never);
  expect([...await repository.publishedDictionaries()]).toEqual([[old.version, old], [current.version, current]]);
  expect(await repository.publishedDictionary()).toEqual(current);
  expect(batchGet).toHaveBeenCalledTimes(2);
});
