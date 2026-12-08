import { expect, test, vi } from 'vitest';
import { PublicSheetsRepository } from '../src/google/published';
import type { GoogleCloudConfig } from '../src/google/config';

const config: GoogleCloudConfig = { schemaVersion: 1, environment: 'production', oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk',
  privateSpreadsheetId: 'private_12345', publicSpreadsheetId: 'public_123456', imageFolderId: 'images_123456',
  backupFolderId: 'backups_12345', teacherAllowlist: ['teacher@example.edu'] };
const range = (name: string, headers: string[], rows: unknown[][]) => ({ range: `${name}!A1:Z`, values: [headers, ...rows] });

test('one batchGet reconstructs and caches a complete published assessment', async () => {
  const batchGet = vi.fn(async (_ranges: readonly string[]) => ({ valueRanges: [
    range('publication_index', ['content_type', 'code', 'active', 'version_id', 'published_at', 'sha256'], [['assessment', 'CLASS1', true, 'v1', '2026-12-03', 'hash']]),
    range('assessment_versions', ['version_id', 'name', 'rules_version', 'schedule_kind', 'schedule_json', 'taxonomy_version', 'pharmacy_version_id', 'published_at', 'sha256'], [['v1', '課堂練習', 'phase2a-2', 'fixed', '{}', 'tax-v1', 'p1', '2026-12-03', 'hash']]),
    range('assessment_cases', ['version_id', 'position', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'answer_json'], [['v1', 0, 'RX1', 'r1', 'prescription', 'RX', 'Pick', 'Why', 60, false, '{"answerMedicineIds":["MED1"]}']]),
    range('assessment_dialogues', ['version_id', 'case_id', 'patient_name', 'speech'], [['v1', 'RX1', '王先生', '您好']]),
    range('assessment_medicines', ['version_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'brand_name', 'image_url'], [
      ['v1', 'MED1', 'Drug', '1 mg', 'tablet', 'CLASS', '[]', 'allowed', 'Brand', 'https://lh3.googleusercontent.com/d/file123'],
      ['v1', 'MED2', 'Legacy drug', '2 mg', 'tablet', '', '[]', '', '', ''],
    ]),
    range('assessment_slots', ['version_id', 'rack_id', 'slot_index', 'medicine_id', 'selectable'], [['v1', 'RX-01', 0, 'MED1', true]]),
    range('assessment_taxonomy', ['version_id', 'kind', 'term_id', 'label'], [['v1', 'drug_class', 'CLASS', 'Class']]),
    range('teaching_versions', ['version_id', 'title', 'published_at', 'sha256'], []),
    range('teaching_medicines', ['version_id', 'position'], []),
  ] }));
  const repository = new PublicSheetsRepository(config, { batchGet } as never);
  expect((await repository.simulationIndex()).codes.CLASS1.active).toBe(true);
  const publication = await repository.assessment('v1');
  expect(publication.edition.cases[0]).toMatchObject({ id: 'RX1', answerMedicineIds: ['MED1'] });
  expect(publication.edition.pharmacy.medicines[0]).toMatchObject({ id: 'MED1', image: 'https://lh3.googleusercontent.com/d/file123' });
  expect(publication.edition.pharmacy.medicines[1]).not.toHaveProperty('image');
  expect(await repository.dialogue('v1')).toEqual({ RX1: { name: '王先生', speech: '您好' } });
  expect(batchGet).toHaveBeenCalledTimes(1);
  expect(batchGet.mock.calls[0][0]).toHaveLength(9);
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
