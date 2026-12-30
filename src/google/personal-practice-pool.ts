import { allowsPractice } from '../simulation/model';
import { identity } from '../model';
import { caseEnabled, latestCases } from '../case-bank/latest';
import type { Bank, Dictionary } from '../case-bank/model';
import { prescriptionAnswerIds } from '../simulation/model';
import type { MedicineReference, SimulationCase, TeachingTaxonomy } from '../simulation/model';
import { validateSimulationEdition } from '../simulation/validation';
import { googleSession } from './session';
import { recordsByRange, SheetsClient } from './sheets';
import { headersFor, publicSheetSchema } from './schema';
import { publishDriveImage, revokePublishedImage } from './drive';
import { GoogleApiError } from './http';
import { markMedicineImagePublished, readMedicineImageRecords, type MedicineImageRecord } from './case-images';
import { GooglePublicationStore } from './google-publication-store';

export type PracticeRows = Readonly<Record<string, readonly (readonly (string | number | boolean)[])[]>>;
export interface PersonalPracticePayload {
  versionId: string;
  sha256: string;
  taxonomyVersion: string;
  rows: PracticeRows;
  caseCount: number;
  medicineCount: number;
}

export class PersonalPracticeSyncError extends Error {
  constructor(message: string) { super(message); this.name = 'PersonalPracticeSyncError'; }
}

const practiceSheets = [
  'personal_practice_cases', 'personal_practice_dialogues',
  'personal_practice_medicines', 'personal_practice_taxonomy',
] as const;
const definition = (sheet: string) => {
  const result = publicSheetSchema.find((item) => item.title === sheet);
  if (!result) throw new Error(`公開題庫 schema 缺少 ${sheet}。`);
  return result;
};
const asCell = (value: unknown) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : String(value ?? '');

function caseAnswer(question: SimulationCase) {
  if (question.kind === 'otc') return {
    ...(question.teaching && { teaching: question.teaching }),
    requiredIndicationIds: question.requiredIndicationIds, allergyDrugClassIds: question.allergyDrugClassIds,
    pregnancy: question.pregnancy, maxDistinctMedicines: question.maxDistinctMedicines,
  };
  return { ...(question.teaching && { teaching: question.teaching }), answerMedicineIds: prescriptionAnswerIds(question) };
}

/** A practice snapshot may combine verified terms from different registered dictionaries.
 * IDs retain their original meaning; never invent or drop a medicine classification.
 * Historical case references must still exist in the dictionary pinned by that case. */
function practiceDictionaries(bank: Bank, published: ReadonlyMap<string, Dictionary>) {
  const dictionaries = new Map(published);
  const draft = bank.dictionaryDraft?.dictionary;
  if (draft) dictionaries.set(draft.version, draft);
  return dictionaries;
}

function taxonomyFor(dictionaries: ReadonlyMap<string, Dictionary>, generation: string): TeachingTaxonomy | undefined {
  const versions = [...dictionaries.values()];
  if (!versions.length) return undefined;
  const terms = (kind: 'indications' | 'drugClasses') =>
    [...new Map(versions.flatMap((dictionary) => dictionary[kind].map(({ id, label }) =>
      [id, { id, label }] as const))).values()];
  return {
    taxonomyVersion: versions.length === 1 ? versions[0].version : `practice-taxonomy-${generation}`,
    indications: terms('indications'),
    drugClasses: terms('drugClasses'),
  };
}

export async function buildPersonalPracticePayload(bank: Bank, generation: string,
  imageUrls: ReadonlyMap<string, string> = new Map(),
  publishedDictionaries: ReadonlyMap<string, Dictionary> = new Map()): Promise<PersonalPracticePayload> {
  const current = latestCases(bank.revisions);
  const revisions = [...current.values()]
    .filter((revision) => caseEnabled(bank, revision) && allowsPractice(revision.question, 'random-practice'))
    .sort((left, right) => left.caseId.localeCompare(right.caseId));
  const dictionaries = practiceDictionaries(bank, publishedDictionaries);
  let taxonomy = taxonomyFor(dictionaries, generation);
  if (revisions.length && !taxonomy) {
    throw new Error(`個人練習同步失敗：案例 ${revisions[0].caseId} 欄位 taxonomy_version 無可用分類字典。`);
  }
  const versionId = `practice-${generation}`;
  let medicines: MedicineReference[] = bank.medicines.map((medicine) => ({
    ...medicine,
    ...(imageUrls.get(medicine.id) && { image: imageUrls.get(medicine.id) }),
  }));
  let cases: SimulationCase[] = revisions.map(({ question }) => {
    if (question.kind !== 'prescription') return question;
    const { answerMedicineId: _legacyAnswerId, ...rest } = question;
    return { ...rest, answerMedicineIds: prescriptionAnswerIds(question) };
  });
  const medicineIds = new Set(medicines.map(({ id }) => id));
  const indicationIds = new Set(taxonomy?.indications.map(({ id }) => id));
  const classIds = new Set(taxonomy?.drugClasses.map(({ id }) => id));
  const errors: string[] = [];
  for (const revision of revisions) {
    const { caseId, question } = revision;
    const pinned = dictionaries.get(revision.taxonomyVersion);
    if (!pinned) errors.push(`案例 ${caseId} 欄位 taxonomy_version（${revision.taxonomyVersion || '空白'}）無可驗證的字典版本`);
    if (question.kind === 'prescription') {
      for (const id of prescriptionAnswerIds(question)) if (!medicineIds.has(id)) errors.push(`案例 ${caseId} 欄位 answerMedicineId／answerMedicineIds 參照不存在的 medicine_id ${id}`);
    }
    if (question.kind === 'otc') {
      if (question.reviewedAnswerMedicineIds) {
        if (!question.reviewedAnswerMedicineIds.length || question.requiredIndicationIds.length || question.maxDistinctMedicines !== 1 ||
          new Set(question.reviewedAnswerMedicineIds).size !== question.reviewedAnswerMedicineIds.length ||
          question.teaching?.modes.some((mode) => mode !== 'random-practice'))
          errors.push(`案例 ${caseId} 單品答案或用途格式不正確`);
        for (const id of question.reviewedAnswerMedicineIds) if (!medicineIds.has(id))
          errors.push(`案例 ${caseId} 參照不存在的已核對答案藥品 ${id}`);
      }
      if (pinned) {
        for (const id of question.requiredIndicationIds) if (!pinned.indications.some((term) => term.id === id))
          errors.push(`案例 ${caseId} 適應症 ID ${id} 不存在於案例的字典版本`);
        for (const id of question.allergyDrugClassIds) if (!pinned.drugClasses.some((term) => term.id === id))
          errors.push(`案例 ${caseId} 過敏分類 ID ${id} 不存在於案例的字典版本`);
      }
    }
  }
  if (errors.length) throw new Error(`個人練習同步失敗：\n${[...new Set(errors)].join('\n')}`);

  // Compile teacher-approved products into an isolated virtual answer category in the
  // immutable practice snapshot. The ordinary OTC accuracy/time engine remains unchanged.
  // No clinical indication or pharmacy master record is modified.
  const virtual = new Map<string, Set<string>>();
  cases = cases.map((question) => {
    if (question.kind !== 'otc' || !question.reviewedAnswerMedicineIds) return question;
    const marker = 'PRACTICE_ANSWER_' + question.id;
    if (indicationIds.has(marker) || classIds.has(marker))
      throw new Error('個人練習專用答案分類與既有字典衝突：' + marker);
    indicationIds.add(marker);
    const accepted = new Set(question.reviewedAnswerMedicineIds);
    virtual.set(marker, new Set(medicines.filter(({ id }) => accepted.has(id)).map(identity)));
    const { reviewedAnswerMedicineIds: _answers, ...rest } = question;
    return { ...rest, requiredIndicationIds: [marker] };
  });
  if (virtual.size && taxonomy) {
    taxonomy = { ...taxonomy, taxonomyVersion: `practice-taxonomy-${generation}`,
      indications: [...taxonomy.indications, ...[...virtual.keys()].map((id) => ({ id, label: '本題合適的單一產品' }))] };
    medicines = medicines.map((medicine) => {
      const markers = [...virtual.entries()].filter(([, keys]) => keys.has(identity(medicine))).map(([marker]) => marker);
      return markers.length && medicine.indicationIds !== undefined
        ? { ...medicine, indicationIds: [...medicine.indicationIds, ...markers] } : medicine;
    });
  }

  if (revisions.length) {
    for (const medicine of medicines) {
      const missing = [
        !medicine.genericName.trim() && 'generic_name', !medicine.strength.trim() && 'strength',
        !medicine.dosageFormId.trim() && 'dosage_form_id',
      ].filter(Boolean);
      if (missing.length) errors.push(`藥品 ${medicine.id} 欄位 ${missing.join('、')}`);
      if (medicine.drugClassId && !classIds.has(medicine.drugClassId)) errors.push(`藥品 ${medicine.id} 欄位 drug_class_id 參照分類不存在：${medicine.drugClassId}`);
      const unknownIndications = medicine.indicationIds?.filter((id) => !indicationIds.has(id)) ?? [];
      if (unknownIndications.length) errors.push(`藥品 ${medicine.id} 欄位 indication_ids_json 參照分類不存在：${unknownIndications.join('、')}`);
    }
    for (const revision of revisions.filter(({ question }) => question.kind === 'otc')) {
      for (const medicine of medicines) {
        const missing = [
          !medicine.drugClassId && 'drug_class_id', medicine.indicationIds === undefined && 'indication_ids_json',
          !medicine.pregnancyStatus && 'pregnancy_status',
        ].filter(Boolean);
        if (missing.length) errors.push(`案例 ${revision.caseId} 判分藥品 ${medicine.id} 缺少欄位 ${missing.join('、')}`);
      }
    }
    if (errors.length) throw new Error(`個人練習同步失敗：\n${[...new Set(errors)].join('\n')}`);
    try {
      validateSimulationEdition({
        schemaVersion: 2, rulesVersion: 'phase2a-2', version: versionId, taxonomy,
        pharmacy: { source: 'personal', layoutVersion: 'c05', medicines, racks: [] }, cases,
      });
    } catch (error) {
      const path = error instanceof Error ? error.message.split(':')[0] : '未知欄位';
      const match = path.match(/^\$\.cases\[(\d+)\](?:\.(.*))?$/);
      const revision = match ? revisions[Number(match[1])] : undefined;
      throw new Error(`個人練習同步失敗：${revision ? `案例 ${revision.caseId} ` : ''}欄位 ${match?.[2] ?? path} 驗證未通過。${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const caseRows = revisions.map(({ caseId, revisionId }, index) => {
    const question = cases[index];
    return [
    versionId, caseId, revisionId, question.kind, question.title, question.prompt, question.explanation,
    question.targetSeconds, true, JSON.stringify(caseAnswer(question)),
  ]; });
  const dialogueRows = revisions.flatMap(({ caseId, dialogue }) => dialogue ? [[versionId, caseId, dialogue.name, dialogue.speech]] : []);
  const medicineRows = medicines.map((medicine) => [versionId, medicine.id, medicine.genericName, medicine.strength,
    medicine.dosageFormId, medicine.drugClassId ?? '', JSON.stringify(medicine.indicationIds ?? []), medicine.pregnancyStatus ?? '', medicine.image ?? '']);
  const taxonomyRows = [
    ...(taxonomy?.indications ?? []).map(({ id, label }) => [versionId, 'indication', id, label]),
    ...(taxonomy?.drugClasses ?? []).map(({ id, label }) => [versionId, 'drug_class', id, label]),
  ];
  const rows: Record<string, readonly (readonly (string | number | boolean)[])[]> = {
    personal_practice_cases: caseRows,
    personal_practice_dialogues: dialogueRows,
    personal_practice_medicines: medicineRows,
    personal_practice_taxonomy: taxonomyRows,
  };
  const digestInput = JSON.stringify({ sourceGeneration: generation, sourceUpdatedAt: bank.updatedAt, taxonomy, rows });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(digestInput));
  const sha256 = Array.from(new Uint8Array(digest)).map((part) => part.toString(16).padStart(2, '0')).join('');
  return {
    versionId,
    sha256,
    taxonomyVersion: taxonomy?.taxonomyVersion ?? '',
    rows,
    caseCount: revisions.length,
    medicineCount: medicines.length,
  };
}

function normalizeRows(rows: readonly (readonly (string | number | boolean)[])[]) {
  return rows.map((row) => row.map(asCell));
}

export function assertPersonalPracticeRows(payload: PersonalPracticePayload, tables: ReadonlyMap<string, Record<string, string | number | boolean>[]>) {
  for (const sheet of practiceSheets) {
    const headers = headersFor(definition(sheet));
    const expected = normalizeRows(payload.rows[sheet] ?? []);
    const actual = (tables.get(sheet) ?? []).filter((row) => String(row.version_id ?? '') === payload.versionId)
      .map((row) => headers.map((header) => row[header] ?? ''));
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new Error(`個人練習同步讀回驗證失敗（${sheet}）；學生題庫維持上一個版本。`);
  }
}

export interface PersonalPracticeSnapshotStore {
  writeRows(payload: PersonalPracticePayload): Promise<void>;
  verifyRows(payload: PersonalPracticePayload): Promise<void>;
  activate(payload: PersonalPracticePayload): Promise<void>;
  verifyActive(payload: PersonalPracticePayload): Promise<void>;
}

/** The active-version pointer is written only after staged data has read back exactly. */
export async function publishPersonalPracticeSnapshotAtomically(store: PersonalPracticeSnapshotStore, payload: PersonalPracticePayload) {
  await store.writeRows(payload);
  await store.verifyRows(payload);
  await store.activate(payload);
  await store.verifyActive(payload);
}

async function isPublicImage(url: string) {
  const response = await fetch(url, { cache: 'no-store' });
  return response.ok && response.headers.get('content-type')?.startsWith('image/');
}

/**
 * Publishes a complete immutable student practice snapshot. Rows are staged and
 * read back before the index pointer is appended, so failures leave the prior
 * pool available to students.
 */
export async function syncPersonalPracticePool(bank: Bank, generation: string, options: { skipMissingImages?: boolean } = {}) {
  const session = googleSession();
  if (!session) throw new Error('請先使用已授權的教師 Google 帳號登入，才能同步個人練習題庫。');
  const publicClient = new SheetsClient(session.config.publicSpreadsheetId, { accessToken: session.accessToken });
  const grants: { fileId: string; permissionId: string; publishedUrl: string; created: boolean }[] = [];
  const publishedImages: { record: MedicineImageRecord; url: string }[] = [];
  const skippedImages: { medicineId: string; fileId: string }[] = [];
  try {
    // Use the same verified registry as the teacher workbench backup validation.
    const { loadBankCatalog } = await import('../case-bank/catalog');
    const catalog = await loadBankCatalog();
    const seed = await buildPersonalPracticePayload(bank, generation, new Map(), catalog.dictionaries);
    const records = seed.caseCount ? await readMedicineImageRecords() : new Map<string, MedicineImageRecord>();
    const imageUrls = new Map<string, string>();
    for (const medicine of seed.caseCount ? bank.medicines : []) {
      const record = records.get(medicine.id);
      if (!record?.fileId || record.status === 'removed') continue;
      let publishedUrl = record.publishedUrl;
      if (record.status !== 'published' || !publishedUrl || !(await isPublicImage(publishedUrl))) {
        try {
          const grant = await publishDriveImage(record.fileId);
          grants.push({ fileId: record.fileId, ...grant });
          publishedUrl = grant.publishedUrl;
        } catch (error) {
          if (!options.skipMissingImages || !(error instanceof GoogleApiError) || error.status !== 404) throw error;
          skippedImages.push({ medicineId: medicine.id, fileId: record.fileId });
          continue;
        }
      }
      if (!publishedUrl || !(await isPublicImage(publishedUrl)))
        throw new Error(`藥品 ${medicine.id} 的圖片無法由學生端匿名讀取；個人練習題庫維持上一個版本。`);
      imageUrls.set(medicine.id, publishedUrl);
      publishedImages.push({ record, url: publishedUrl });
    }
    const omitted = new Set(skippedImages.map(({ medicineId }) => medicineId));
    const publicationBank = omitted.size ? { ...bank, medicines: bank.medicines.map(medicine => {
      if (!omitted.has(medicine.id)) return medicine;
      const { image: _image, ...withoutImage } = medicine;
      return withoutImage;
    }) } : bank;
    const payload = seed.caseCount ? await buildPersonalPracticePayload(publicationBank, generation, imageUrls, catalog.dictionaries) : seed;
    const taxonomyVersion = payload.taxonomyVersion;
    const indexRow = [payload.versionId, generation, bank.updatedAt, taxonomyVersion, new Date().toISOString(), payload.sha256,
      payload.caseCount, payload.medicineCount];
    await publishPersonalPracticeSnapshotAtomically({
      writeRows: async (next) => {
        for (const sheet of practiceSheets) {
          const rows = normalizeRows(next.rows[sheet] ?? []);
          if (rows.length) await publicClient.append(`${sheet}!A:Z`, rows);
        }
      },
      verifyRows: async (next) => {
        const staged = recordsByRange(await publicClient.batchGet(practiceSheets.map((sheet) => `${sheet}!A:Z`)));
        assertPersonalPracticeRows(next, staged);
      },
      activate: async () => { await publicClient.append('personal_practice_index!A:H', [indexRow]); },
      verifyActive: async (next) => {
        const activation = recordsByRange(await publicClient.batchGet(['personal_practice_index!A:H']));
        const latest = activation.get('personal_practice_index')?.at(-1);
        if (!latest || String(latest.version_id) !== next.versionId || String(latest.sha256) !== next.sha256)
          throw new Error('個人練習題庫啟用列讀回驗證失敗；請保留目前學生端版本並重試。');
      },
    }, payload);
    const checkedAt = new Date().toISOString();
    await Promise.allSettled(publishedImages.map(({ record, url }) => markMedicineImagePublished(record, url, checkedAt)));
    return { versionId: payload.versionId, cases: payload.caseCount, medicines: payload.medicineCount, skippedImages };
  } catch (error) {
    const store = new GooglePublicationStore();
    await Promise.allSettled(grants.filter(({ created }) => created).map(async ({ fileId, permissionId, publishedUrl }) => {
      if (!(await store.isPublishedImageReferenced(publishedUrl))) await revokePublishedImage(fileId, permissionId);
    }));
    const detail = error instanceof Error ? error.message : String(error);
    throw new PersonalPracticeSyncError(`個人練習題庫同步失敗；學生仍使用上一個可用版本。請修正錯誤後按「重試同步個人練習題庫」。\n${detail}`);
  }
}

