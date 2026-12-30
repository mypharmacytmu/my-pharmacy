import { allowsPractice } from '../simulation/model';
import { resolveAssessment } from './latest';
import { strToU8, zipSync } from 'fflate';
import { validateDialogue } from '../operation/dialogue';
import { validateTeacherPublication } from '../simulation/teacher-publication';
import type { SimulationIndex } from '../simulation/validation';
import type { CodeIndex } from '../teaching';
import { assessmentIds, revisionKey, taxonomy, validateDictionaryTransition, type Assessment, type Bank, type Dictionary, type DictionaryDraft } from './model';

export type ReleaseContext = { index: SimulationIndex; teaching: CodeIndex; dictionary?: Dictionary; dictionaries?: ReadonlyMap<string, Dictionary> };

export function prepareAssessment(bank: Bank, assessment: Assessment, dictionary: Dictionary, current: ReleaseContext) {
  assessment = resolveAssessment(bank, assessment);
  const { code, version, manifest } = assessmentIds(assessment);
  const published = current.dictionaries?.get(dictionary.version);
  if (published && JSON.stringify(published) !== JSON.stringify(dictionary)) throw new Error('評量字典與正式版本內容不一致。');
  if (current.dictionary && !published && current.dictionary.version !== dictionary.version)
    dictionaryReleaseFiles(bank.dictionaryDraft, current, dictionary);
  if (!assessment.name.trim()) throw new Error('請填寫評量名稱。');
  if (Object.hasOwn(current.index.codes, code) || Object.hasOwn(current.teaching.codes, code))
    throw new Error('此代碼已使用，請輸入新的代碼。');
  if (Object.values(current.index.codes).some((entry) => entry.manifest === manifest))
    throw new Error('此教師版本已發布，請建立新版本。');
  const revisions = assessment.selected.map((key) => {
    const revision = bank.revisions.find((item) => revisionKey(item) === key);
    if (!revision || (assessment.selectedCaseIds === undefined && (bank.inactiveKeys?.includes(key) || revision.status !== 'active')) || revision.taxonomyVersion !== dictionary.version)
      throw new Error('選題含已停用或不相容的案例修訂：' + key);
    if (assessment.entryMode && !allowsPractice(revision.question, assessment.entryMode))
      throw new Error('案例未開放此考卷用途：' + revision.caseId);
    return revision;
  });
  const cases = revisions.map(({ question }) => question);
  assertActiveTaxonomy(dictionary, cases, bank.medicines, assessment.racks);
  const caseIds = cases.map(({ id }) => id);
  const snapshot = taxonomy(dictionary);
  const publication = validateTeacherPublication({
    ...(assessment.entryMode && { entryMode: assessment.entryMode }),
    edition: {
      schemaVersion: 2, rulesVersion: 'phase2a-2', version, taxonomy: snapshot,
      pharmacy: { source: 'teacher', layoutVersion: 'c05', medicines: bank.medicines, racks: assessment.racks },
      cases,
    },
    schedule: assessment.schedule?.kind === 'pool'
      ? { kind: 'pool', caseIds, counts: assessment.schedule.counts }
      : { kind: 'fixed', caseIds },
    review: { taxonomyVersion: dictionary.version, approvedCaseIds: caseIds },
  }, manifest);
  const dialogue = {
    schemaVersion: 1, personalSourceVersion: '', teacherVersion: version,
    cases: Object.fromEntries(revisions.flatMap((item) => item.dialogue ? [[item.caseId, item.dialogue]] : [])),
    teacherBrands: bank.brands,
  };
  validateDialogue(dialogue);
  return {
    publication, dialogue, revisions, version,
    proposal: { code, entry: { active: assessment.active, manifest } },
    metadata: { schemaVersion: 1, name: assessment.name.trim(), code, version,
      revisions: revisions.map((revision) => ({ ...revision, stage: 'published' as const })) },
  };
}

export function assertActiveTaxonomy(dictionary: Dictionary, cases: readonly import('../simulation/model').SimulationCase[],
  medicines: readonly import('../simulation/model').MedicineReference[], racks: Assessment['racks']) {
  const indications = new Set(dictionary.indications.filter(({ status }) => status === 'deprecated').map(({ id }) => id));
  const classes = new Set(dictionary.drugClasses.filter(({ status }) => status === 'deprecated').map(({ id }) => id));
  for (const item of cases) {
    if (item.kind === 'otc' && (item.requiredIndicationIds.some((id) => indications.has(id)) ||
        item.allergyDrugClassIds.some((id) => classes.has(id)))) throw new Error('案例使用已停用分類：' + item.id);
  }
  const stocked = new Set(racks.flatMap(({ placements }) => placements.filter(({ selectable }) => selectable).map(({ medicineId }) => medicineId)));
  for (const medicine of medicines) if (stocked.has(medicine.id) &&
    (medicine.indicationIds?.some((id) => indications.has(id)) || (medicine.drugClassId && classes.has(medicine.drugClassId)))) {
    throw new Error('可選藥品使用已停用分類：' + medicine.id);
  }
}

export function dictionaryReleaseFiles(draft: DictionaryDraft | undefined, current: ReleaseContext, dictionary: Dictionary) {
  if (!draft?.approvedAt || !current.dictionary || draft.baseVersion !== current.dictionary.version ||
      JSON.stringify(draft.dictionary) !== JSON.stringify(dictionary) || current.dictionaries?.has(dictionary.version)) {
    throw new Error('評量依賴尚未核准或已過時的字典。請先檢查並建立新字典版本。');
  }
  validateDictionaryTransition(current.dictionary, dictionary);
  return {
    'taxonomy-proposal.json': { schemaVersion: 1, baseVersion: draft.baseVersion, version: dictionary.version, approvedAt: draft.approvedAt },
    ['public/simulation/taxonomies/' + dictionary.version + '.json']: dictionary,
  };
}

export async function fileHash(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map((part) => part.toString(16).padStart(2, '0')).join('');
}

export async function packageAssessment(bank: Bank, assessment: Assessment, dictionary: Dictionary, current: ReleaseContext) {
  const release = prepareAssessment(bank, assessment, dictionary, current);
  const prefix = 'public/simulation/';
  const files = {
    [prefix + release.proposal.entry.manifest]: release.publication,
    [prefix + 'dialogue/teacher/' + release.version + '.json']: release.dialogue,
    [prefix + 'case-bank/' + release.version + '.json']: release.metadata,
    'index-proposal.json': release.proposal,
    'validation.json': { result: 'passed', version: release.version, caseCount: release.revisions.length, taxonomy: dictionary.version },
  };
  const dependencies = current.dictionary && !current.dictionaries?.has(dictionary.version) && current.dictionary.version !== dictionary.version
    ? dictionaryReleaseFiles(bank.dictionaryDraft, current, dictionary) : {};
  return releaseZip({ ...files, ...dependencies }, release.version);
}

export function packageDictionary(draft: DictionaryDraft, current: ReleaseContext) {
  return releaseZip(dictionaryReleaseFiles(draft, current, draft.dictionary), draft.dictionary.version, 'dictionary');
}

async function releaseZip(files: Record<string, unknown>, version: string, kind?: 'dictionary') {
  const bytes = Object.fromEntries(Object.entries(files).map(([path, data]) => [path, strToU8(JSON.stringify(data, null, 2) + '\n')]));
  const manifest = await Promise.all(Object.entries(bytes).map(async ([path, data]) => ({ path, sha256: await fileHash(data) })));
  return zipSync({
    ...bytes,
    'release.json': strToU8(JSON.stringify({ schemaVersion: 1, version, kind, files: manifest }, null, 2) + '\n'),
    'REVIEW.txt': strToU8('請由維護者套用新增檔案，核對索引提案的原始版本與新增項目。\n確認案例版本、出題順序、教師庫存。此包尚未上線。\n'),
  });
}
