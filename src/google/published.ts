import type { PatientDialogue } from '../operation/dialogue';
import type { MedicineReference, PharmacySnapshot, SimulationCase, TeachingTaxonomy } from '../simulation/model';
import type { TeacherVersionReader } from '../simulation/teacher-loader';
import type { SimulationIndex } from '../simulation/validation';
import { normalizeCode, validatePack, type TeachingPack } from '../teaching';
import { hasGoogleResourceIds, loadGoogleCloudConfig, type GoogleCloudConfig } from './config';
import { recordsByRange, SheetsClient } from './sheets';
import type { PersonalCaseSource, PersonalPracticeConfig } from '../simulation/personal-practice';
import { validateDictionary, type Dictionary } from '../case-bank/model';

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
const sha256 = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))]
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');
function json<T>(row: RecordRow, key: string, fallback?: T): T {
  const value = text(row, key);
  if (!value && fallback !== undefined) return fallback;
  try { return JSON.parse(value) as T; } catch { throw new Error(`公開資料欄位 ${key} 不是有效 JSON。`); }
}

export type PublishedTables = ReadonlyMap<string, RecordRow[]>;

export class PublicSheetsRepository {
  private pending?: Promise<PublishedTables>;
  private dictionaryPending?: Promise<Map<string, Dictionary>>;
  constructor(readonly config: GoogleCloudConfig, private readonly client = new SheetsClient(config.publicSpreadsheetId, { apiKey: config.apiKey })) {}

  readAll(signal?: AbortSignal) {
    this.pending ??= this.client.batchGet(publicRanges, signal).then(recordsByRange);
    return this.pending.catch((error) => { this.pending = undefined; throw error; });
  }

  clearPageCache() { this.pending = undefined; this.dictionaryPending = undefined; }

  /** Read all previously activated immutable versions, not just CURRENT.
   * Cases may remain pinned to a historical dictionary after a new term is published. */
  publishedDictionaries(signal?: AbortSignal) {
    this.dictionaryPending ??= this.readAll(signal).then(async (tables) => {
      const entries = (tables.get('publication_index') ?? []).filter((row) => text(row, 'content_type') === 'taxonomy' &&
        text(row, 'code') === 'CURRENT' && bool(row, 'active'));
      const indexed = new Map<string, RecordRow>();
      for (const entry of entries) {
        const version = text(entry, 'version_id');
        if (indexed.has(version) && text(indexed.get(version)!, 'sha256') !== text(entry, 'sha256'))
          throw new Error('分類字典索引含互相衝突的版本：' + version);
        indexed.delete(version);
        indexed.set(version, entry);
      }
      const dictionaries = new Map<string, Dictionary>();
      if (!indexed.size) return dictionaries;
      const result = recordsByRange(await this.client.batchGet(['taxonomy_versions!A:F', 'taxonomy_terms!A:E'], signal));
      for (const [version, entry] of indexed) {
        const header = (result.get('taxonomy_versions') ?? []).find((row) => text(row, 'version_id') === version);
        if (!header || text(header, 'sha256') !== text(entry, 'sha256'))
          throw new Error('正式分類字典版本資料不完整：' + version);
        const terms = (result.get('taxonomy_terms') ?? []).filter((row) => text(row, 'version_id') === version);
        const dictionary = validateDictionary({
          schemaVersion: 1,
          version,
          indications: terms.filter((row) => text(row, 'kind') === 'indication')
            .map((row) => ({ id: text(row, 'term_id'), label: text(row, 'label'), status: text(row, 'status') })),
          drugClasses: terms.filter((row) => text(row, 'kind') === 'drug_class')
            .map((row) => ({ id: text(row, 'term_id'), label: text(row, 'label'), status: text(row, 'status') })),
        });
        if (dictionary.indications.length !== integer(header, 'indication_count') ||
            dictionary.drugClasses.length !== integer(header, 'drug_class_count'))
          throw new Error('正式分類字典項目數量不符：' + version);
        if (await sha256(dictionary) !== text(header, 'sha256')) throw new Error('正式分類字典內容雜湊不符：' + version);
        dictionaries.set(version, dictionary);
      }
      return dictionaries;
    }).catch((error) => { this.dictionaryPending = undefined; throw error; });
    return this.dictionaryPending;
  }

  async publishedDictionary(signal?: AbortSignal) {
    return [...(await this.publishedDictionaries(signal)).values()].at(-1);
  }

  async readSlotDesignVersion(versionId: string, signal?: AbortSignal) {
    let tables: ReadonlyMap<string, RecordRow[]>;
    try { tables = recordsByRange(await this.client.batchGet(['slot_design_versions!A:F'], signal)); }
    catch (error) {
      throw new Error('公開試算表尚未建立 slot_design_versions 分頁；請先新增該分頁及文件指定的表頭，再發布格位。', { cause: error });
    }
    const rows = tables.get('slot_design_versions') ?? [];
    const row = rows.find((item) => text(item, 'version_id') === versionId);
    if (!row) return undefined;
    const code = text(row, 'code');
    const medicines = json<MedicineReference[]>(row, 'medicines_json');
    const racks = json<PharmacySnapshot['racks']>(row, 'racks_json');
    const sha = await sha256({ code, medicines, racks });
    if (sha !== text(row, 'sha256')) throw new Error('已發布格位版本的內容雜湊不符。');
    return { code, versionId, sha256: sha, publishedAt: text(row, 'published_at'), medicines, racks };
  }

  async currentSlotDesign(rawCode: string, signal?: AbortSignal) {
    const code = normalizeCode(rawCode);
    const rows = (await this.readAll(signal)).get('publication_index') ?? [];
    const entry = [...rows].reverse().find((row) => text(row, 'content_type') === 'slot_design' && text(row, 'code') === code);
    if (!entry) return undefined;
    if (!bool(entry, 'active')) return undefined;
    const design = await this.readSlotDesignVersion(text(entry, 'version_id'), signal);
    if (!design || design.code !== code || design.sha256 !== text(entry, 'sha256'))
      throw new Error('目前組卷格位版本資料不完整。');
    return design;
  }

  async publishedSlotDesignCodes(signal?: AbortSignal) {
    const rows = (await this.readAll(signal)).get('publication_index') ?? [];
    const latest = new Map<string, boolean>();
    for (const row of rows) {
      if (text(row, 'content_type') !== 'slot_design') continue;
      const code = normalizeCode(text(row, 'code'));
      latest.set(code, bool(row, 'active'));
    }
    return [...latest].filter(([, active]) => active).map(([code]) => code).sort();
  }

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

  /** Only active, published teaching editions can supply display-only package photos. */
  async teachingPhotoCandidates(signal?: AbortSignal) {
    const tables = await this.readAll(signal);
    const current = new Map<string, RecordRow>();
    for (const row of tables.get('publication_index') ?? []) {
      if (text(row, 'content_type') === 'teaching') current.set(normalizeCode(text(row, 'code')), row);
    }
    const versions = new Set([...current.values()].filter(row => bool(row, 'active')).map(row => text(row, 'version_id')));
    return (tables.get('teaching_medicines') ?? []).filter(row => versions.has(text(row, 'version_id')) && text(row, 'image_url'))
      .map(row => ({ genericName: text(row, 'generic_name'), strength: text(row, 'strength'),
        dosageFormId: text(row, 'dosage_form_id'), brand: text(row, 'brand'), image: text(row, 'image_url') }));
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
    const scheduleData = json<{ otc?: number; prescription?: number; entryMode?: 'personal-assessment' | 'teacher-assessment' }>(header, 'schedule_json');
    const schedule = scheduleKind === 'pool'
      ? { kind: 'pool' as const, caseIds: rows.map((row) => text(row, 'case_id')), counts: { otc: scheduleData.otc!, prescription: scheduleData.prescription! } }
      : { kind: 'fixed' as const, caseIds: rows.map((row) => text(row, 'case_id')) };
    return {
      edition: { schemaVersion: 2 as const, rulesVersion: text(header, 'rules_version') as 'phase2a-1' | 'phase2a-2', version, taxonomy,
        pharmacy: { source: 'teacher' as const, layoutVersion: 'c05' as const, medicines, racks: [...racks].map(([rackId, placements]) => ({ rackId, placements })) }, cases },
      ...(scheduleData.entryMode !== undefined && { entryMode: scheduleData.entryMode }),
      schedule, review: { taxonomyVersion: taxonomy.taxonomyVersion, approvedCaseIds: cases.map(({ id }) => id) },
    };
  }

  async dialogue(version: string, signal?: AbortSignal) {
    const rows = ((await this.readAll(signal)).get('assessment_dialogues') ?? []).filter((row) => text(row, 'version_id') === version);
    return Object.fromEntries(rows.map((row) => [text(row, 'case_id'), { name: text(row, 'patient_name'), speech: text(row, 'speech') } satisfies PatientDialogue]));
  }

  /** Display-only names from the same immutable assessment version; never part of scoring identity. */
  async teacherBrands(version: string, signal?: AbortSignal): Promise<Record<string, string>> {
    const rows = (await this.readAll(signal)).get('assessment_medicines') ?? [];
    return Object.fromEntries(rows.filter((row) => text(row, 'version_id') === version &&
      text(row, 'medicine_id') && text(row, 'brand_name').trim())
      .map((row) => [text(row, 'medicine_id'), text(row, 'brand_name').trim()]));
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

export async function clearPublicSheetsCache() {
  (await repositoryPromise)?.clearPageCache();
}

export function sheetsTeacherReader(repository: PublicSheetsRepository, legacyIndex: () => Promise<unknown>, signal?: AbortSignal): TeacherVersionReader {
  return {
    readV1Index: legacyIndex,
    readV2Index: () => repository.simulationIndex(signal),
    readManifest: async (path, code) => {
      const version = path.match(/^versions\/([a-z0-9-]{1,80})\.json$/)?.[1];
      if (!version) throw new Error('評量版本路徑無效。');
      const assessment = await repository.assessment(version, signal);
      if (!code) return assessment;
      const design = await repository.currentSlotDesign(code, signal);
      if (!design) return assessment;
      const medicines = new Map(assessment.edition.pharmacy.medicines.map((item) => [item.id, item]));
      for (const item of design.medicines) medicines.set(item.id, { ...medicines.get(item.id), ...item });
      return { ...assessment, edition: { ...assessment.edition,
        pharmacy: { ...assessment.edition.pharmacy, medicines: [...medicines.values()], racks: design.racks } } };
    },
  };
}
