import { blankBank, type Bank, type Revision } from '../case-bank/model';
import type { MedicineReference, SimulationCase } from '../simulation/model';
import { googleSession } from './session';
import { recordsByRange, SheetsClient, type SheetValues } from './sheets';

export class PrivateBankSavedPracticeSyncError extends Error {
  constructor(message: string) { super(message); this.name = 'PrivateBankSavedPracticeSyncError'; }
}

const ranges = ['meta!A:D', 'medicine_catalog!A:K', 'medicine_brands!A:F', 'case_revisions!A:P', 'case_dialogues!A:E',
  'taxonomy_versions!A:F', 'taxonomy_terms!A:F'] as const;
type Row = Record<string, string | number | boolean>;
const s = (row: Row, key: string) => String(row[key] ?? '');
const b = (row: Row, key: string) => row[key] === true || String(row[key]).toLowerCase() === 'true';
const j = <T>(row: Row, key: string, fallback: T): T => s(row, key) ? JSON.parse(s(row, key)) as T : fallback;

function activeRows(tables: ReadonlyMap<string, Row[]>) {
  const generations = (tables.get('meta') ?? []).filter((row) => s(row, 'key') === 'bank_generation');
  const active = generations.at(-1);
  const generation = active ? s(active, 'value') : '';
  const rows = (name: string) => (tables.get(name) ?? []).filter((row) => s(row, 'generation_id') === generation);
  return { generation, updatedAt: active ? s(active, 'updated_at') : '', rows };
}

export async function readCloudBank(): Promise<Bank> {
  const session = googleSession();
  if (!session) throw new Error('請先使用已授權的教師 Google 帳號登入。');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const tables = recordsByRange(await client.batchGet(ranges));
  const { generation, updatedAt, rows } = activeRows(tables);
  if (!generation) return blankBank;
  const medicines: MedicineReference[] = rows('medicine_catalog').map((row) => ({
    id: s(row, 'medicine_id'), genericName: s(row, 'generic_name'), strength: s(row, 'strength'), dosageFormId: s(row, 'dosage_form_id'),
    ...(s(row, 'drug_class_id') && { drugClassId: s(row, 'drug_class_id') }),
    ...(s(row, 'indication_ids_json') && { indicationIds: j<string[]>(row, 'indication_ids_json', []) }),
    ...(s(row, 'pregnancy_status') && { pregnancyStatus: s(row, 'pregnancy_status') as MedicineReference['pregnancyStatus'] }),
  }));
  const brands = Object.fromEntries(rows('medicine_brands').map((row) => [s(row, 'medicine_id'), s(row, 'brand_name')]));
  const taxonomyVersion = rows('taxonomy_versions').at(-1);
  const dictionaryDraft = taxonomyVersion ? {
    baseVersion: s(taxonomyVersion, 'base_version'),
    dictionary: { schemaVersion: 1 as const, version: s(taxonomyVersion, 'taxonomy_version'),
      indications: rows('taxonomy_terms').filter((row) => s(row, 'kind') === 'indications').map((row) => ({ id: s(row, 'term_id'), label: s(row, 'label'), status: s(row, 'status') as 'active' | 'deprecated' })),
      drugClasses: rows('taxonomy_terms').filter((row) => s(row, 'kind') === 'drugClasses').map((row) => ({ id: s(row, 'term_id'), label: s(row, 'label'), status: s(row, 'status') as 'active' | 'deprecated' })) },
    ...(s(taxonomyVersion, 'approved_at') && { approvedAt: s(taxonomyVersion, 'approved_at') }),
  } : undefined;
  const dialogues = new Map(rows('case_dialogues').map((row) => [`${s(row, 'case_id')}/${s(row, 'revision_id')}`, { name: s(row, 'patient_name'), speech: s(row, 'speech') }]));
  const revisions: Revision[] = rows('case_revisions').map((row) => {
    const common = { id: s(row, 'case_id'), title: s(row, 'title'), prompt: s(row, 'prompt'), explanation: s(row, 'explanation'),
      targetSeconds: Number(row.target_seconds), allowPersonalPractice: b(row, 'allow_personal_practice') };
    const question = { ...common, kind: s(row, 'case_kind'), ...j<Record<string, unknown>>(row, 'answer_json', {}) } as unknown as SimulationCase;
    const key = `${s(row, 'case_id')}/${s(row, 'revision_id')}`;
    return { caseId: s(row, 'case_id'), revisionId: s(row, 'revision_id'), question, dialogue: dialogues.get(key),
      // review_status is a retained legacy Sheet column and is deliberately ignored.
      taxonomyVersion: s(row, 'taxonomy_version'), status: s(row, 'lifecycle_status') as Revision['status'],
      stage: s(row, 'stage') as Revision['stage'], createdAt: s(row, 'created_at'), updatedAt: s(row, 'updated_at') };
  });
  const optionsRow = [...(tables.get('meta') ?? [])].reverse().find((row) => s(row, 'key') === 'bank_options');
  const options = optionsRow ? j<Partial<Bank>>(optionsRow, 'value', {}) : {};
  // Legacy private assessment drafts are intentionally ignored. Only a successful publication activates a student code.
  return { schemaVersion: 1, updatedAt, revisions, medicines, brands, assessments: [], dictionaryDraft,
    inactiveKeys: options.inactiveKeys, caseBankPhase: options.caseBankPhase, caseStatus: options.caseStatus,
    exportedCases: options.exportedCases, exportedCaseStates: options.exportedCaseStates };
}

const values = (headers: string[], rows: unknown[][]): SheetValues => [headers, ...rows] as unknown as SheetValues;

export async function saveCloudBank(next: Bank, expectedUpdatedAt: string) {
  const session = googleSession();
  if (!session) throw new Error('請先使用已授權的教師 Google 帳號登入。');
  const current = await readCloudBank();
  if (current.updatedAt !== expectedUpdatedAt) throw new Error('雲端草稿已由其他人更新。請重新載入並比較後再儲存。');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const generation = crypto.randomUUID();
  const tables: [string, SheetValues][] = [];
  tables.push(['medicine_catalog', values(['generation_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'status', 'row_version', 'updated_at'], next.medicines.map((item) => [generation, item.id, item.genericName, item.strength, item.dosageFormId, item.drugClassId ?? '', JSON.stringify(item.indicationIds ?? []), item.pregnancyStatus ?? '', 'active', 1, next.updatedAt]))]);
  tables.push(['medicine_brands', values(['generation_id', 'medicine_id', 'brand_id', 'brand_name', 'status', 'updated_at'], Object.entries(next.brands).map(([medicineId, brand]) => [generation, medicineId, 'primary', brand, 'active', next.updatedAt]))]);
  tables.push(['case_revisions', values(['generation_id', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'taxonomy_version', 'review_status', 'lifecycle_status', 'stage', 'answer_json', 'created_at', 'updated_at'], next.revisions.map((item) => {
    const { id: _id, title, prompt, explanation, targetSeconds, allowPersonalPractice, kind, ...answer } = item.question;
    return [generation, item.caseId, item.revisionId, kind, title, prompt, explanation, targetSeconds, allowPersonalPractice, item.taxonomyVersion, '', item.status, item.stage, JSON.stringify(answer), item.createdAt, item.updatedAt];
  }))]);
  const latestCases = new Map<string, Revision>();
  for (const revision of next.revisions) if (!latestCases.has(revision.caseId) || latestCases.get(revision.caseId)!.updatedAt < revision.updatedAt) latestCases.set(revision.caseId, revision);
  tables.push(['cases', values(['generation_id', 'case_id', 'current_revision_id', 'status', 'created_at', 'updated_at', 'row_version'], [...latestCases.values()].map((item) => [generation, item.caseId, item.revisionId, next.caseStatus?.[item.caseId] ?? item.status, item.createdAt, item.updatedAt, 1]))]);
  tables.push(['case_dialogues', values(['generation_id', 'case_id', 'revision_id', 'patient_name', 'speech'], next.revisions.flatMap((item) => item.dialogue ? [[generation, item.caseId, item.revisionId, item.dialogue.name, item.dialogue.speech]] : []))]);
  if (next.dictionaryDraft) {
    tables.push(['taxonomy_versions', values(['generation_id', 'taxonomy_version', 'base_version', 'status', 'approved_at', 'created_at'], [[generation, next.dictionaryDraft.dictionary.version, next.dictionaryDraft.baseVersion, next.dictionaryDraft.approvedAt ? 'approved' : 'draft', next.dictionaryDraft.approvedAt ?? '', next.updatedAt]])]);
    tables.push(['taxonomy_terms', values(['generation_id', 'taxonomy_version', 'kind', 'term_id', 'label', 'status'], [
      ...next.dictionaryDraft.dictionary.indications.map((term) => [generation, next.dictionaryDraft!.dictionary.version, 'indications', term.id, term.label, term.status]),
      ...next.dictionaryDraft.dictionary.drugClasses.map((term) => [generation, next.dictionaryDraft!.dictionary.version, 'drugClasses', term.id, term.label, term.status]),
    ])]);
  }
  // Each append is a staging write. No reader observes it until the final meta row activates the generation.
  for (const [sheet, rows] of tables) if (rows.length > 1) await client.append(`${sheet}!A:Z`, rows.slice(1));
  const options = { inactiveKeys: next.inactiveKeys, caseBankPhase: next.caseBankPhase, caseStatus: next.caseStatus,
    exportedCases: next.exportedCases, exportedCaseStates: next.exportedCaseStates };
  await client.append('meta!A:D', [['bank_options', JSON.stringify(options), next.updatedAt, session.email],
    ['bank_generation', generation, next.updatedAt, session.email]]);
  try {
    const { syncPersonalPracticePool } = await import('./personal-practice-pool');
    await syncPersonalPracticePool(next, generation);
  } catch (error) {
    // The private save is already committed. The publisher keeps the previous
    // public pool active and the admin UI offers an explicit retry.
    if (error instanceof Error) throw new PrivateBankSavedPracticeSyncError(
      `私人案例已儲存，但${error.message}`,
    );
    throw new PrivateBankSavedPracticeSyncError('私人案例已儲存，但個人練習同步失敗；學生仍使用上一個可用版本。');
  }
}
