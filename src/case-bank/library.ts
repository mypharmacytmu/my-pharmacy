import { strToU8, zipSync } from 'fflate';
import { caseEnabled, latestCases, sameCaseContent } from './latest';
import { prescriptionAnswerIds, type MedicineReference } from '../simulation/model';
import { stableId, validateDraftCases, type Bank, type Dictionary, type Revision } from './model';
import { dictionaryReleaseFiles, fileHash, type ReleaseContext } from './publication';

export const libraryRoot = 'public/simulation/case-library/';
export const libraryIndexPath = libraryRoot + 'index.json';
export interface LibraryRef {
  revisionId: string;
  taxonomyVersion: string;
  updatedAt: string;
  sha256: string;
}
export interface LibraryIndex {
  schemaVersion: 1;
  cases: Record<string, { active: boolean; current: string; history: LibraryRef[] }>;
  medicineCatalogs: { version: string; sha256: string }[];
}
export const revisionPath = (id: string, version: string) => 'revisions/' + id + '/' + version + '.json';
export const medicinePath = (version: string) => 'medicines/' + version + '.json';
export const jsonBytes = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + '\n');
export const libraryDigest = (index: LibraryIndex) => fileHash(jsonBytes(index));
const hashPattern = /^[0-9a-f]{64}$/;

export function validateLibraryIndex(input: unknown): LibraryIndex {
  const index = input as LibraryIndex;
  if (index?.schemaVersion !== 1 || !index.cases || typeof index.cases !== 'object' || Array.isArray(index.cases) ||
      !Array.isArray(index.medicineCatalogs)) throw new Error('公開題庫索引格式無效。');
  for (const [id, row] of Object.entries(index.cases)) {
    if (!stableId.test(id) || typeof row?.active !== 'boolean' || !Array.isArray(row.history) ||
        row.history.at(-1)?.revisionId !== row.current ||
        new Set(row.history.map((item) => item?.revisionId)).size !== row.history.length ||
        row.history.some((item) => !item || typeof item.revisionId !== 'string' || !stableId.test(item.revisionId) ||
          typeof item.taxonomyVersion !== 'string' || !stableId.test(item.taxonomyVersion) || typeof item.updatedAt !== 'string' ||
          !Number.isFinite(Date.parse(item.updatedAt)) || typeof item.sha256 !== 'string' || !hashPattern.test(item.sha256))) throw new Error('公開題庫修訂索引無效：' + id);
  }
  if (index.medicineCatalogs.some((item) => !item || typeof item.version !== 'string' || !stableId.test(item.version) ||
      typeof item.sha256 !== 'string' || !hashPattern.test(item.sha256)) ||
      new Set(index.medicineCatalogs.map(({ version }) => version)).size !== index.medicineCatalogs.length)
    throw new Error('共用藥品索引格式無效。');
  return index;
}

export interface LibraryMedicines { medicines: MedicineReference[]; brands: Record<string, string> }
export const emptyMedicines: LibraryMedicines = { medicines: [], brands: {} };

export function equalMedicine(left: MedicineReference, right: MedicineReference) {
  const fields = ({ id, genericName, strength, dosageFormId, indicationIds, drugClassId, pregnancyStatus }: MedicineReference) =>
    [id, genericName, strength, dosageFormId, indicationIds && [...indicationIds].sort(), drugClassId, pregnancyStatus];
  return JSON.stringify(fields(left)) === JSON.stringify(fields(right));
}

export function mergeLibraryMedicines(official: LibraryMedicines, bank: LibraryMedicines): LibraryMedicines {
  const meds = new Map(official.medicines.map((item) => [item.id, item]));
  for (const item of bank.medicines) {
    const previous = meds.get(item.id);
    if (previous && !equalMedicine(previous, item)) throw new Error('共用藥品 ID 資料衝突：' + item.id);
    if (!previous) meds.set(item.id, item);
  }
  const brands = { ...official.brands };
  for (const [id, value] of Object.entries(bank.brands)) {
    if (Object.hasOwn(brands, id) && brands[id] !== value) throw new Error('共用藥品商品名有衝突：' + id);
    if (!meds.has(id) || typeof value !== 'string' || !value.trim()) throw new Error('共用藥品商品名格式無效：' + id);
    Object.defineProperty(brands, id, { value, enumerable: true, configurable: true, writable: true });
  }
  return { medicines: [...meds.values()], brands };
}

export function validateLibraryRevision(revision: Revision, dictionary: Dictionary, catalog: LibraryMedicines) {
  if (revision.stage !== 'published') throw new Error('案例尚未建立可發布版本：' + revision.caseId);
  const allIndications = new Map(dictionary.indications.map((term) => [term.id, term.status]));
  const allClasses = new Map(dictionary.drugClasses.map((term) => [term.id, term.status]));
  const question = revision.question;
  if (question.kind === 'otc' && question.reviewedAnswerMedicineIds) throw new Error('單品案例須由教師管理頁同步個人練習，不支援舊式案例發布包。');
  if (question.kind === 'otc' && (question.requiredIndicationIds.some((id) => allIndications.get(id) !== 'active') ||
      question.allergyDrugClassIds.some((id) => allClasses.get(id) !== 'active')))
    throw new Error('案例引用未知或停用分類：' + revision.caseId);
  const relevant = catalog.medicines.filter((item) => (!item.drugClassId || allClasses.has(item.drugClassId)) &&
    (!item.indicationIds || item.indicationIds.every((id) => allIndications.has(id))));
  validateDraftCases([revision], relevant, dictionary);
  if (question.kind === 'prescription') {
    const missing = relevant.filter((item) => prescriptionAnswerIds(question).includes(item.id) &&
      (!item.drugClassId || !item.indicationIds || !item.pregnancyStatus)).map(({ id }) => id);
    if (missing.length) throw new Error('處方答案藥品資料不完整：' + revision.caseId + ' · ' + missing.join('、'));
  }
  if (question.kind === 'prescription' && relevant.some((item) => prescriptionAnswerIds(question).includes(item.id) &&
      ((item.drugClassId && allClasses.get(item.drugClassId) !== 'active') ||
        item.indicationIds?.some((id) => allIndications.get(id) !== 'active'))))
    throw new Error('處方答案引用已停用的藥品分類：' + revision.caseId);
}

export interface LibraryProposal {
  schemaVersion: 1;
  baseSha256: string;
  cases: { id: string; active: boolean; revision?: LibraryRef }[];
  medicineCatalog?: { version: string; sha256: string };
}

export function mergeLibraryIndex(index: LibraryIndex, proposal: LibraryProposal): LibraryIndex {
  const cases = { ...index.cases };
  const seen = new Set<string>();
  for (const { id, active, revision } of proposal.cases) {
    if (!stableId.test(id) || seen.has(id) || typeof active !== 'boolean') throw new Error('案例更新提案無效：' + id);
    seen.add(id);
    const current = Object.hasOwn(cases, id) ? cases[id] : undefined;
    if (revision) {
      if (current?.history.some((item) => item.revisionId === revision.revisionId)) throw new Error('已發布修訂不可覆寫：' + id);
      Object.defineProperty(cases, id, { value: { active, current: revision.revisionId, history: [...(current?.history ?? []), revision] },
        enumerable: true, configurable: true, writable: true });
    } else {
      if (!current || current.active === active) throw new Error('沒有可更新的案例狀態：' + id);
      cases[id] = { ...current, active };
    }
  }
  return validateLibraryIndex({ ...index, cases,
    medicineCatalogs: [...index.medicineCatalogs, ...(proposal.medicineCatalog ? [proposal.medicineCatalog] : [])] });
}

export async function packageLibrary(bank: Bank, ids: readonly string[], index: LibraryIndex, official: LibraryMedicines,
  context: ReleaseContext) {
  if (new Set(ids).size !== ids.length) throw new Error('發布清單含重複案例。');
  const catalog = mergeLibraryMedicines(official, bank);
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  const operations: LibraryProposal['cases'] = [];
  const latest = latestCases(bank.revisions);
  const dependencies = new Set<string>();
  const exported: string[] = [];
  for (const id of ids) {
    const item = latest.get(id);
    if (!item) throw new Error('找不到案例：' + id);
    const current = Object.hasOwn(index.cases, id) ? index.cases[id] : undefined;
    const active = caseEnabled(bank, item);
    const published = current && bank.revisions.find((row) => row.caseId === id &&
      row.revisionId === current.current && row.stage === 'published');
    if (current && !published) throw new Error('無法核對已發布案例版本：' + id);
    if (item.stage === 'published') {
      if (!current || item.revisionId !== current.current)
        throw new Error('找不到可發布的題庫草稿：' + id);
      if (current.active === active) throw new Error('案例內容與狀態無變更，已略過：' + id);
      operations.push({ id, active });
      continue;
    }
    const dict = context.dictionaries?.get(item.taxonomyVersion) ?? bank.dictionaryDraft?.dictionary;
    if (!dict || dict.version !== item.taxonomyVersion) throw new Error('案例分類版本無法發布：' + id);
    if (!context.dictionaries?.has(dict.version)) dependencies.add(dict.version);
    const revision = { ...item, stage: 'published' as const };
    validateLibraryRevision(revision, dict, catalog);
    if (published && sameCaseContent(published, item)) {
      if (current.active === active) throw new Error('案例內容與狀態無變更，已略過：' + id);
      operations.push({ id, active });
      continue;
    }
    const bytes = jsonBytes(revision);
    files[libraryRoot + revisionPath(id, revision.revisionId)] = bytes;
    operations.push({ id, active, revision: { revisionId: revision.revisionId, taxonomyVersion: revision.taxonomyVersion,
      sha256: await fileHash(bytes), updatedAt: revision.updatedAt } });
    exported.push(id + '/' + revision.revisionId);
  }
  // Store a new immutable catalogue only when shared medicine content changes.
  const hasMedicines = catalog.medicines.length !== official.medicines.length ||
    Object.keys(catalog.brands).length !== Object.keys(official.brands).length;
  const catalogVersion = hasMedicines ? 'catalog-' + crypto.randomUUID() : undefined;
  const proposal: LibraryProposal = { schemaVersion: 1, baseSha256: await libraryDigest(index), cases: operations };
  if (catalogVersion) {
    const bytes = jsonBytes(catalog);
    files[libraryRoot + medicinePath(catalogVersion)] = bytes;
    proposal.medicineCatalog = { version: catalogVersion, sha256: await fileHash(bytes) };
    if (bank.dictionaryDraft && catalog.medicines.some((item) =>
      item.indicationIds?.some((id) => ![...(context.dictionaries?.values() ?? [])].some((dict) => dict.indications.some((term) => term.id === id))) ||
      (item.drugClassId && ![...(context.dictionaries?.values() ?? [])].some((dict) => dict.drugClasses.some((term) => term.id === item.drugClassId))))) {
      dependencies.add(bank.dictionaryDraft.dictionary.version);
    }
  }
  if (!operations.length && !hasMedicines) throw new Error('沒有可發布的案例或藥品變更。');
  for (const version of dependencies) {
    if (bank.dictionaryDraft?.dictionary.version !== version) throw new Error('缺少相依的已核准字典。');
    for (const [path, content] of Object.entries(dictionaryReleaseFiles(bank.dictionaryDraft, context, bank.dictionaryDraft.dictionary)))
      files[path] = jsonBytes(content);
  }
  mergeLibraryIndex(index, proposal);
  files['library-proposal.json'] = jsonBytes(proposal);
  files['validation.json'] = jsonBytes({ result: 'passed', revisions: exported.length, caseChanges: operations.length, medicines: catalog.medicines.length });
  const hashes = await Promise.all(Object.entries(files).map(async ([path, data]) => ({ path, sha256: await fileHash(data) })));
  return { exported, states: Object.fromEntries(operations.map(({ id, active }) => [id, active ? 'active' : 'inactive'])),
    bytes: zipSync({ ...files, 'release.json': jsonBytes({ schemaVersion: 1, kind: 'case-library', files: hashes }),
      'REVIEW.txt': strToU8('案例題庫發布包。請用 apply-case-library-release.ts 驗證與套用。\n') }) };
}
