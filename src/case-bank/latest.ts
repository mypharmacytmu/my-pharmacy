import { allowsPractice, caseTeaching, practiceModes, type PracticeMode } from '../simulation/model';
import type { Assessment, Bank, Revision } from './model';
import { revisionKey } from './model';

const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

export function latestCases(revisions: readonly Revision[]) {
  const byRevision = new Map<string, Revision>();
  for (const row of revisions) {
    const key = revisionKey(row);
    const previous = byRevision.get(key);
    if (!previous || (row.stage === previous.stage
      ? row.updatedAt > previous.updatedAt
      : row.stage === 'published')) byRevision.set(key, row);
  }
  const latest = new Map<string, Revision>();
  for (const row of byRevision.values()) {
    const previous = latest.get(row.caseId);
    const order = previous && (compare(row.updatedAt, previous.updatedAt)
      || Number(row.stage === 'draft') - Number(previous.stage === 'draft')
      || compare(row.createdAt, previous.createdAt)
      || compare(row.revisionId, previous.revisionId));
    if (!previous || (order ?? 0) > 0) latest.set(row.caseId, row);
  }
  return latest;
}

export const assessmentCaseIds = (assessment: Assessment) =>
  assessment.selectedCaseIds ?? assessment.selected.map((key) => key.split('/')[0]);

function canonical(input: unknown): unknown {
  if (Array.isArray(input)) return input.map(canonical);
  if (input && typeof input === 'object')
    return Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return input;
}

const caseContent = (item: Revision) => JSON.stringify(canonical([item.question, item.dialogue, item.taxonomyVersion]));
export const sameCaseContent = (left: Revision, right: Revision) => caseContent(left) === caseContent(right);

export function applyCaseUpdate(bank: Bank, row: Revision, previous?: Revision) {
  if (previous && sameCaseContent(previous, row)) return { revisions: bank.revisions, result: '略過' as const };
  if (previous) row = { ...row, status: previous.status,
    updatedAt: previous.updatedAt >= row.updatedAt ? new Date(Date.parse(previous.updatedAt) + 1).toISOString() : row.updatedAt };
  if (previous?.stage === 'draft' && !bank.exportedCases?.includes(revisionKey(previous))) {
    return {
      revisions: bank.revisions.map((item) => revisionKey(item) === revisionKey(previous)
        ? { ...row, revisionId: previous.revisionId, createdAt: previous.createdAt, status: previous.status } : item),
      result: '更新' as const,
    };
  }
  return { revisions: [...bank.revisions, row], result: previous ? '更新' as const : '新增' as const };
}

export function caseEnabled(bank: Bank, revision: Revision) {
  return (bank.caseStatus && Object.hasOwn(bank.caseStatus, revision.caseId)
    ? bank.caseStatus[revision.caseId] : revision.status) === 'active';
}

/** Cases eligible for a newly started personal-practice run; stage is legacy workflow metadata. */
export function personalPracticeCaseIds(bank: Bank, revisions: readonly Revision[] = bank.revisions) {
  return [...latestCases(revisions).values()]
    .filter((revision) => caseEnabled(bank, revision) && allowsPractice(revision.question, 'random-practice'))
    .map(({ caseId }) => caseId);
}

/** Preserve unresolvable legacy values and duplicates so the editor can repair them. */
export function migrateBank(bank: Bank, published: readonly Revision[]) {
  if (bank.caseBankPhase === 2) return bank;
  const all = [...bank.revisions, ...published];
  const refs = new Map(all.map((revision) => [revisionKey(revision), revision.caseId]));
  const latest = latestCases(all);
  const inactive = new Set(bank.inactiveKeys);
  return { ...bank, caseBankPhase: 2 as const, caseStatus: Object.fromEntries([...latest.values()]
    .filter((row) => inactive.has(revisionKey(row))).map((row) => [row.caseId, 'inactive' as const])),
    assessments: bank.assessments.map((assessment) => ({
      ...assessment, selectedCaseIds: assessment.selectedCaseIds ?? assessment.selected.map((key) => refs.get(key) ?? key),
    })),
  };
}

export function resolveAssessment(bank: Bank, assessment: Assessment) {
  if (assessment.selectedCaseIds === undefined) return assessment;
  const latest = latestCases(bank.revisions);
  if (new Set(assessment.selectedCaseIds).size !== assessment.selectedCaseIds.length)
    throw new Error('題序含重複案例，請移除重複項目。');
  return { ...assessment, selected: assessment.selectedCaseIds.map((id) => {
    const revision = latest.get(id);
    if (!revision) throw new Error('題序引用找不到的案例：' + id + '。請在評量編輯中移除或重新選題。');
    if (!caseEnabled(bank, revision)) throw new Error('案例已停用：' + id);
    return revisionKey(revision);
  }) };
}

/** Update only usage metadata, preserving the pinned taxonomy and clinical content. */
export function setCasePracticeModes(bank: Bank, published: readonly Revision[], ids: readonly string[],
  modes: readonly PracticeMode[], now: string, newId: () => string = () => crypto.randomUUID()): Bank {
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error('請提供不重複的案例 ID。');
  if (modes.some((mode) => !practiceModes.includes(mode)) || new Set(modes).size !== modes.length)
    throw new Error('案例用途不正確。');
  const latest = latestCases([...bank.revisions, ...published]);
  const missing = ids.filter((id) => !latest.has(id));
  if (missing.length) throw new Error('找不到案例：' + missing.join('、'));
  let next = bank;
  for (const id of ids) {
    const previous = latest.get(id)!;
    if (previous.question.kind === 'otc' && previous.question.reviewedAnswerMedicineIds && modes.some((mode) => mode !== 'random-practice'))
      throw new Error(id + ' 為單品案例，僅支援個人隨機練習。');
    const meta = caseTeaching(previous.question);
    const question = { ...previous.question, allowPersonalPractice: modes.includes('random-practice'),
      teaching: { ...meta, modes: [...modes] } };
    if (previous.question.teaching && JSON.stringify(question) === JSON.stringify(previous.question)) continue;
    const row = { ...previous, question, stage: 'draft' as const, revisionId: newId(), createdAt: now, updatedAt: now };
    const update = applyCaseUpdate(next, row, previous);
    next = { ...next, revisions: update.revisions };
  }
  return next;
}
