import { strToU8, zipSync } from 'fflate';
import { validateDialogue } from '../operation/dialogue';
import { validateTeacherPublication } from '../simulation/teacher-publication';
import type { SimulationIndex } from '../simulation/validation';
import type { CodeIndex } from '../teaching';
import { assessmentIds, revisionKey, taxonomy, type Assessment, type Bank, type Dictionary } from './model';

export type ReleaseContext = { index: SimulationIndex; teaching: CodeIndex };

export function prepareAssessment(bank: Bank, assessment: Assessment, dictionary: Dictionary, current: ReleaseContext) {
  const { code, version, manifest } = assessmentIds(assessment);
  if (!assessment.name.trim()) throw new Error('請填寫評量名稱。');
  if (Object.hasOwn(current.index.codes, code) || Object.hasOwn(current.teaching.codes, code))
    throw new Error('此代碼已使用，請輸入新的代碼。');
  if (Object.values(current.index.codes).some((entry) => entry.manifest === manifest))
    throw new Error('此教師版本已發布，請建立新版本。');
  const revisions = assessment.selected.map((key) => {
    const revision = bank.revisions.find((item) => revisionKey(item) === key);
    if (!revision || bank.inactiveKeys?.includes(key) || revision.status !== 'active' || revision.taxonomyVersion !== dictionary.version)
      throw new Error('選題含已停用或不相容的案例修訂：' + key);
    if (revision.review !== '已核准') throw new Error('案例尚待教師核准：' + revision.caseId);
    return revision;
  });
  const cases = revisions.map(({ question }) => question);
  const caseIds = cases.map(({ id }) => id);
  const snapshot = taxonomy(dictionary);
  const publication = validateTeacherPublication({
    edition: {
      schemaVersion: 2, rulesVersion: 'phase2a-2', version, taxonomy: snapshot,
      pharmacy: { source: 'teacher', layoutVersion: 'c05', medicines: bank.medicines, racks: assessment.racks },
      cases,
    },
    schedule: { kind: 'fixed', caseIds },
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
  const bytes = Object.fromEntries(Object.entries(files).map(([path, data]) => [path, strToU8(JSON.stringify(data, null, 2) + '\n')]));
  const manifest = await Promise.all(Object.entries(bytes).map(async ([path, data]) => ({ path, sha256: await fileHash(data) })));
  return zipSync({
    ...bytes,
    'release.json': strToU8(JSON.stringify({ schemaVersion: 1, version: release.version, files: manifest }, null, 2) + '\n'),
    'REVIEW.txt': strToU8('請由維護者套用新增檔案，只合併 index-proposal.json 的單一項目。\n確認案例審核、出題順序、教師庫存。此包尚未上線。\n'),
  });
}
