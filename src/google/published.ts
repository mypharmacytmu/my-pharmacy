import type { PatientDialogue } from '../operation/dialogue';
import type { MedicineReference, PharmacySnapshot, SimulationCase, TeachingTaxonomy } from '../simulation/model';
import type { TeacherVersionReader } from '../simulation/teacher-loader';
import type { SimulationIndex } from '../simulation/validation';
import { normalizeCode, validatePack, type TeachingPack } from '../teaching';
import { hasGoogleResourceIds, loadGoogleCloudConfig, type GoogleCloudConfig } from './config';
import { recordsByRange, SheetsClient } from './sheets';
import type { PersonalCaseSource, PersonalPracticeConfig } from '../simulation/personal-practice';

const publicRanges = [
  'publication_index!A:F', 'assessment_versions!A:J', 'assessment_cases!A:K',
  'assessment_dialogues!A:D', 'assessment_medicines!A:J', 'assessment_slots!A:E',
  'assessment_taxonomy!A:D', 'teaching_versions!A:D', 'teaching_medicines!A:M',
] as const;
const personalPracticeRanges = [
  'personal_practice_index!A:H', 'personal_practice_cases!A:J', 'personal_practice_dialogues!A:D',
  'personal_practice_medicines!A:I', 'personal_practice_taxonomy!A:D',
] as const;

type RecordRow = Record<string, string | number | boolean>;
const text = (row: RecordRow, key: string) => String(row[key] ?? '');
const bool = (row: RecordRow, key: string) => row[key] === true || String(row[key]).toLowerCase() === 'true';
const integer = (row: RecordRow, key: string) => {
  const value = Number(row[key]);
  if (!Number.isSafeInteger(value)) throw new Error(`公開資料欄位 ${key} 必須是整數。`);
  return value;
};
function json<T>(row: RecordRow, key: string, fallback?: T): T {
  const value = text(row, key);
  if (!value && fallback !== undefined) return fallback;
  try { return JSON.parse(value) as T; } catch { throw new Error(`公開資料欄位 ${key} 不是有效 JSON。`); }
}

export type PublishedTables = ReadonlyMap<string, RecordRow[]>;

export class PublicSheetsRepository {
  private pending?: Promise<PublishedTables>;
  constructor(readonly config: GoogleCloudConfig, private readonly client = new SheetsClient(config.publicSpreadsheetId, { apiKey: config.apiKey })) {}

  readAll(signal?: AbortSignal) {
    this.pending ??= this.client.batchGet(publicRanges, signal).then(recordsByRange);
    return this.pending.catch((error) => { this.pending = undefined; throw error; });
  }

  clearPageCache() { this.pending = undefined; }

  async loadTeachingPack(rawCode: string, signal?: AbortSignal): Promise<TeachingPack> {
    const code = normalizeCode(rawCode);
    const tables = await this.readAll(signal);
    const index = tables.get('publication_index') ?? [];
    const entry = [...index].reverse().find((row) => text(row, 'content_type') === 'teaching' && text(row, 'code') === code);
    if (!entry) throw new Error('找不到這組教材代碼。');
    if (!bool(entry, 'active')) throw new Error('這組代碼已停用。');
    const version = text(entry, 'version_id');
    const header = (tables.get('teaching_versions') ?? []).find((row) => text(row, 'version_id') === version);
    if (!header) throw new Error('教材版本資料不完整。');
    const medicines = (tables.get('teaching_medicines') ?? []).filter((row) => text(row, 'version_id') === version)
      .sort((a, b) => integer(a, 'position') - integer(b, 'position')).map((row) => ({
        genericName: text(row, 'generic_name'), strength: text(row, 'strength'), dosageFormId: text(row, 'dosage_form_id'),
        ...(text(row, 'brand') && { brand: text(row, 'brand') }), ...(text(row, 'category') && { category: text(row, 'category') }),
        ...(text(row, 'indication') && { indication: text(row, 'indication') }),
        ...(text(row, 'classification') && { classification: text(row, 'classification') }),
        ...(text(row, 'template') && { template: text(row, 'template') }),
        ...(text(row, 'image_url') && { image: text(row, 'image_url') }),
        ...(text(row, 'crop_json') && { crop: json(row, 'crop_json') }),
        ...(text(row, 'palette_json') && { palette: json(row, 'palette_json') }),
      }));
    return validatePack({ schemaVersion: 1, title: text(header, 'title'), version, medicines }, `versions/${version}.json`);
  }

  async simulationIndex(signal?: AbortSignal): Promise<SimulationIndex> {
    const rows = (await this.readAll(signal)).get('publication_index') ?? [];
    return { schemaVersion: 2, codes: Object.fromEntries(rows.filter((row) => text(row, 'content_type') === 'assessment').map((row) => {
      const code = normalizeCode(text(row, 'code'));
      return [code, { active: bool(row, 'active'), manifest: `versions/${text(row, 'version_id')}.json` }];
    })) };
  }

  async teachingIndex(signal?: AbortSignal) {
    const rows = (await this.readAll(signal)).get('publication_index') ?? [];
    return { schemaVersion: 1 as const, codes: Object.fromEntries(rows.filter((row) => text(row, 'content_type') === 'teaching').map((row) => {
      const code = normalizeCode(text(row, 'code'));
      return [code, { active: bool(row, 'active'), manifest: `versions/${text(row, 'version_id')}.json` }];
    })) };
  }

  async assessment(version: string, signal?: AbortSignal) {
    const tables = await this.readAll(signal);
    const header = (tables.get('assessment_versions') ?? []).find((row) => text(row, 'version_id') === version);
    if (!header) throw new Error('找不到評量版本。');
    const rows = (tables.get('assessment_cases') ?? []).filter((row) => text(row, 'version_id') === version)
      .sort((a, b) => integer(a, 'position') - integer(b, 'position'));
    const cases: SimulationCase[] = rows.map((row) => {
      const common = { id: text(row, 'case_id'), title: text(row, 'title'), prompt: text(row, 'prompt'), explanation: text(row, 'explanation'),
        targetSeconds: Number(row.target_seconds), allowPersonalPractice: bool(row, 'allow_personal_practice') };
      return text(row, 'case_kind') === 'otc'
        ? { ...common, kind: 'otc', ...json<Omit<Extract<SimulationCase, { kind: 'otc' }>, keyof typeof common | 'kind'>>(row, 'answer_json') }
        : { ...common, kind: 'prescription', ...json<Record<string, unknown>>(row, 'answer_json') } as unknown as SimulationCase;
    });
    const medicines: MedicineReference[] = (tables.get('assessment_medicines') ?? []).filter((row) => text(row, 'version_id') === version).map((row) => ({
      id: text(row, 'medicine_id'), genericName: text(row, 'generic_name'), strength: text(row, 'strength'), dosageFormId: text(row, 'dosage_form_id'),
      ...(text(row, 'drug_class_id') && { drugClassId: text(row, 'drug_class_id') }),
      ...(text(row, 'indication_ids_json') && { indicationIds: json<string[]>(row, 'indication_ids_json') }),
      ...(text(row, 'pregnancy_status') && { pregnancyStatus: text(row, 'pregnancy_status') as MedicineReference['pregnancyStatus'] }),
      ...(text(row, 'image_url') && { image: text(row, 'image_url') }),
    }));
    const slots = (tables.get('assessment_slots') ?? []).filter((row) => text(row, 'version_id') === version);
    const racks = new Map<string, PharmacySnapshot['racks'][number]['placements'][number][]>();
    for (const row of slots) {
      const rackId = text(row, 'rack_id');
      racks.set(rackId, [...(racks.get(rackId) ?? []), { slotIndex: integer(row, 'slot_index'), medicineId: text(row, 'medicine_id'), selectable: bool(row, 'selectable') }]);
    }
    const terms = (tables.get('assessment_taxonomy') ?? []).filter((row) => text(row, 'version_id') === version);
    const taxonomy: TeachingTaxonomy = {
      taxonomyVersion: text(header, 'taxonomy_version'),
      indications: terms.filter((row) => text(row, 'kind') === 'indication').map((row) => ({ id: text(row, 'term_id'), label: text(row, 'label') })),
      drugClasses: terms.filter((row) => text(row, 'kind') === 'drug_class').map((row) => ({ id: text(row, 'term_id'), label: text(row, 'label') })),
    };
    const scheduleKind = text(header, 'schedule_kind');
    const schedule = scheduleKind === 'pool'
      ? { kind: 'pool' as const, caseIds: rows.map((row) => text(row, 'case_id')), counts: json<{ otc: number; prescription: number }>(header, 'schedule_json') }
      : { kind: 'fixed' as const, caseIds: rows.map((row) => text(row, 'case_id')) };
    return {
      edition: { schemaVersion: 2 as const, rulesVersion: text(header, 'rules_version') as 'phase2a-1' | 'phase2a-2', version, taxonomy,
        pharmacy: { source: 'teacher' as const, layoutVersion: 'c05' as const, medicines, racks: [...racks].map(([rackId, placements]) => ({ rackId, placements })) }, cases },
      schedule, review: { taxonomyVersion: taxonomy.taxonomyVersion, approvedCaseIds: cases.map(({ id }) => id) },
    };
  }

  async dialogue(version: string, signal?: AbortSignal) {
    const rows = ((await this.readAll(signal)).get('assessment_dialogues') ?? []).filter((row) => text(row, 'version_id') === version);
    return Object.fromEntries(rows.map((row) => [text(row, 'case_id'), { name: text(row, 'patient_name'), speech: text(row, 'speech') } satisfies PatientDialogue]));
  }

  async personalPractice(signal?: AbortSignal) {
    const tables = recordsByRange(await this.client.batchGet(personalPracticeRanges, signal));
    const index = tables.get('personal_practice_index')?.at(-1);
    if (!index) return undefined;
    const version = text(index, 'version_id');
    if (!version) throw new Error('個人練習題庫索引缺少 version_id。');
    const caseRows = (tables.get('personal_practice_cases') ?? []).filter((row) => text(row, 'version_id') === version);
    const medicineRows = (tables.get('personal_practice_medicines') ?? []).filter((row) => text(row, 'version_id') === version);
    const taxonomyRows = (tables.get('personal_practice_taxonomy') ?? []).filter((row) => text(row, 'version_id') === version);
    if (caseRows.length !== integer(index, 'case_count') || medicineRows.length !== integer(index, 'medicine_count'))
      throw new Error('個人練習題庫版本資料不完整，請聯絡教師重新同步。');
    const taxonomyVersion = text(index, 'taxonomy_version');
    const source: PersonalCaseSource = {
      schemaVersion: 2, rulesVersion: 'phase2a-2', version,
      cases: caseRows.map((row) => {
        const common = { id: text(row, 'case_id'), title: text(row, 'title'), prompt: text(row, 'prompt'), explanation: text(row, 'explanation'),
          targetSeconds: Number(row.target_seconds), allowPersonalPractice: bool(row, 'allow_personal_practice') };
        const answer = json<Record<string, unknown>>(row, 'answer_json');
        return text(row, 'case_kind') === 'otc'
          ? { ...common, kind: 'otc' as const, ...answer } as unknown as SimulationCase
          : { ...common, kind: 'prescription' as const, ...answer } as unknown as SimulationCase;
      }),
      medicines: medicineRows.map((row) => ({ id: text(row, 'medicine_id'), genericName: text(row, 'generic_name'),
        strength: text(row, 'strength'), dosageFormId: text(row, 'dosage_form_id'),
        ...(text(row, 'drug_class_id') && { drugClassId: text(row, 'drug_class_id') }),
        ...(text(row, 'indication_ids_json') && { indicationIds: json<string[]>(row, 'indication_ids_json') }),
        ...(text(row, 'pregnancy_status') && { pregnancyStatus: text(row, 'pregnancy_status') as MedicineReference['pregnancyStatus'] }),
        ...(text(row, 'image_url') && { image: text(row, 'image_url') }),
      })),
      taxonomy: {
        taxonomyVersion,
        indications: taxonomyRows.filter((row) => text(row, 'kind') === 'indication').map((row) => ({ id: text(row, 'term_id'), label: text(row, 'label') })),
        drugClasses: taxonomyRows.filter((row) => text(row, 'kind') === 'drug_class').map((row) => ({ id: text(row, 'term_id'), label: text(row, 'label') })),
      },
    };
    const dialogues = Object.fromEntries((tables.get('personal_practice_dialogues') ?? [])
      .filter((row) => text(row, 'version_id') === version)
      .map((row) => [text(row, 'case_id'), { name: text(row, 'patient_name'), speech: text(row, 'speech') }]));
    const config: PersonalPracticeConfig = { version, sourceVersion: version, taxonomyVersion,
      eligibleCaseIds: source.cases.map(({ id }) => id) };
    const bindings = source.medicines.map(({ id, genericName, strength, dosageFormId }) => ({
      identity: { genericName, strength, dosageFormId }, teachingMedicineId: id,
    }));
    return { source, config, dialogues, bindings, caseCount: caseRows.length, medicineCount: medicineRows.length };
  }

  async personalPracticeDialogue(version: string, signal?: AbortSignal) {
    const rows = recordsByRange(await this.client.batchGet(['personal_practice_dialogues!A:D'], signal))
      .get('personal_practice_dialogues') ?? [];
    return Object.fromEntries(rows.filter((row) => text(row, 'version_id') === version)
      .map((row) => [text(row, 'case_id'), { name: text(row, 'patient_name'), speech: text(row, 'speech') } satisfies PatientDialogue]));
  }
}

let repositoryPromise: Promise<PublicSheetsRepository | undefined> | undefined;
export function publicSheetsRepository(signal?: AbortSignal) {
  repositoryPromise ??= loadGoogleCloudConfig(signal).then((config) => config && hasGoogleResourceIds(config) ? new PublicSheetsRepository(config) : undefined)
    .catch((error) => { repositoryPromise = undefined; throw error; });
  return repositoryPromise;
}

export function sheetsTeacherReader(repository: PublicSheetsRepository, legacyIndex: () => Promise<unknown>, signal?: AbortSignal): TeacherVersionReader {
  return {
    readV1Index: legacyIndex,
    readV2Index: () => repository.simulationIndex(signal),
    readManifest: (path) => {
      const version = path.match(/^versions\/([a-z0-9-]{1,80})\.json$/)?.[1];
      if (!version) throw new Error('評量版本路徑無效。');
      return repository.assessment(version, signal);
    },
  };
}
