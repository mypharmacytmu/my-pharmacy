import { allowsPractice, type AssessmentMode, type SimulationCase, type SimulationEdition } from './model';
import { SimulationValidationError, validateTeacherEdition } from './validation';

type CaseKind = SimulationCase['kind'];
export type TeacherCaseCounts = Readonly<Record<CaseKind, number>>;

export type TeacherSchedule =
  | { readonly kind: 'fixed'; readonly caseIds: readonly string[] }
  | { readonly kind: 'pool'; readonly caseIds: readonly string[]; readonly counts: TeacherCaseCounts };

export interface TeacherPublication {
  readonly edition: SimulationEdition;
  readonly entryMode?: AssessmentMode;
  readonly schedule: TeacherSchedule;
  readonly review: {
    readonly taxonomyVersion: string;
    readonly approvedCaseIds: readonly string[];
  };
}

const verifiedPublication = Symbol('verified-teacher-publication');
export type ValidatedTeacherPublication = TeacherPublication & { readonly [verifiedPublication]: true };

const kinds = ['otc', 'prescription'] as const;
type JsonObject = Record<string, unknown>;

function issue(path: string, code: string, reason: string, caseId?: string): never {
  throw new SimulationValidationError(path, code, reason, { caseId });
}

function record(value: unknown, path: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    issue(path, 'type', 'Expected an object');
  return value as JsonObject;
}

function onlyFields(value: JsonObject, keys: readonly string[], path: string): void {
  for (const key of Object.keys(value))
    if (!keys.includes(key)) issue(path + '.' + key, 'unknown_field', 'Unsupported field');
}

function caseIdList(value: unknown, cases: ReadonlyMap<string, SimulationCase>, path: string): string[] {
  if (!Array.isArray(value) || value.length === 0) issue(path, 'case_list', 'Expected a nonempty case ID list');
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const [index, id] of value.entries()) {
    const item = `${path}[${index}]`;
    if (typeof id !== 'string' || !cases.has(id))
      issue(item, 'reference', 'Case does not exist in the edition', typeof id === 'string' ? id : undefined);
    if (seen.has(id)) issue(item, 'duplicate', 'Duplicate case ID', id);
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function countsFor(ids: readonly string[], cases: ReadonlyMap<string, SimulationCase>) {
  const counts = { otc: 0, prescription: 0 };
  for (const id of ids) counts[cases.get(id)!.kind]++;
  return counts;
}

function validateSchedule(value: unknown, cases: ReadonlyMap<string, SimulationCase>): TeacherSchedule {
  const path = '$.schedule';
  const schedule = record(value, path);
  const kind = schedule.kind;
  if (kind !== 'fixed' && kind !== 'pool') issue(path + '.kind', 'schedule_kind', 'Expected fixed or pool');
  onlyFields(schedule, kind === 'fixed' ? ['kind', 'caseIds'] : ['kind', 'caseIds', 'counts'], path);
  const caseIds = caseIdList(schedule.caseIds, cases, path + '.caseIds');
  if (kind === 'fixed') return { kind, caseIds };
  const limits = record(schedule.counts, path + '.counts');
  onlyFields(limits, kinds, path + '.counts');
  const available = countsFor(caseIds, cases);
  const counts = { otc: 0, prescription: 0 };
  for (const type of kinds) {
    const count = limits[type];
    const countPath = path + '.counts.' + type;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      issue(countPath, 'count', 'Expected a nonnegative integer');
    if (count > available[type])
      issue(countPath, 'insufficient_cases', `Requested ${count} but the pool contains ${available[type]} ${type} cases`);
    counts[type] = count;
  }
  if (counts.otc === 0 && counts.prescription === 0)
    issue(path + '.counts', 'empty_schedule', 'A teacher assessment must include at least one case');
  return { kind, caseIds, counts };
}

function validateEdition(value: unknown, manifest?: string): SimulationEdition {
  try {
    return validateTeacherEdition(value, manifest);
  } catch (error) {
    if (!(error instanceof SimulationValidationError)) throw error;
    const index = /^\$\.cases\[(\d+)\]/.exec(error.path)?.[1];
    const medicineIndex = /^\$\.pharmacy\.medicines\[(\d+)\]/.exec(error.path)?.[1];
    const raw = value as {
      cases?: readonly { id?: unknown; answerMedicineId?: unknown; answerMedicineIds?: unknown; kind?: unknown }[];
      pharmacy?: { medicines?: readonly { id?: unknown }[] };
    } | null;
    const rawCases = Array.isArray(raw?.cases) ? raw.cases : [];
    const medicineId = medicineIndex === undefined ? undefined : raw?.pharmacy?.medicines?.[Number(medicineIndex)]?.id;
    const affected = typeof medicineId === 'string'
      ? rawCases.find((question) => question?.kind === 'prescription' && (question.answerMedicineId === medicineId ||
        (Array.isArray(question.answerMedicineIds) && question.answerMedicineIds.includes(medicineId))))
      : undefined;
    const id = index !== undefined ? rawCases[Number(index)]?.id : affected?.id;
    throw new SimulationValidationError('$.edition' + error.path.slice(1), error.code, error.reason, {
      caseId: error.caseId ?? (typeof id === 'string' ? id : undefined),
      medicineIds: error.medicineIds ?? (typeof medicineId === 'string' ? [medicineId] : undefined),
    });
  }
}

function freezeTree<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

/** Validate the whole published edition, then detach and freeze it before student use. */
export function validateTeacherPublication(value: unknown, manifest?: string): ValidatedTeacherPublication {
  const publication = record(value, '$');
  onlyFields(publication, ['edition', 'schedule', 'review', 'entryMode'], '$');
  const entryMode = publication.entryMode;
  if (entryMode !== undefined && entryMode !== 'personal-assessment' && entryMode !== 'teacher-assessment')
    issue('$.entryMode', 'mode', 'Invalid assessment entry mode');
  const edition = validateEdition(publication.edition, manifest);
  const cases = new Map(edition.cases.map((question) => [question.id, question]));
  const review = record(publication.review, '$.review');
  onlyFields(review, ['taxonomyVersion', 'approvedCaseIds'], '$.review');
  if (review.taxonomyVersion !== edition.taxonomy.taxonomyVersion)
    issue('$.review.taxonomyVersion', 'taxonomy_version', 'Review and edition taxonomy versions differ');
  const approvedCaseIds = caseIdList(review.approvedCaseIds, cases, '$.review.approvedCaseIds');
  const approved = new Set(approvedCaseIds);
  for (const [index, question] of edition.cases.entries()) {
    if (!approved.has(question.id))
      issue(`$.edition.cases[${index}]`, 'unapproved_case', 'Case is missing teacher approval', question.id);
  }
  const schedule = validateSchedule(publication.schedule, cases);
  if (entryMode !== undefined) for (const id of schedule.caseIds) {
    if (!allowsPractice(cases.get(id)!, entryMode))
      issue('$.entryMode', 'mode', 'Case is not enabled for this assessment mode', id);
  }
  return freezeTree({
    edition: structuredClone(edition), schedule,
    ...(entryMode !== undefined && { entryMode }),
    review: { taxonomyVersion: edition.taxonomy.taxonomyVersion, approvedCaseIds },
    [verifiedPublication]: true,
  });
}

export function assessmentEntryAllowed(publication: TeacherPublication, mode: AssessmentMode) {
  return publication.entryMode === undefined || publication.entryMode === mode;
}

export function teacherScheduleCounts(publication: ValidatedTeacherPublication): TeacherCaseCounts {
  const { schedule } = publication;
  return schedule.kind === 'pool' ? schedule.counts
    : countsFor(schedule.caseIds, new Map(publication.edition.cases.map((question) => [question.id, question])));
}

function shuffled<T>(values: readonly T[], random: () => number): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const picked = Math.floor(random() * (index + 1));
    [result[index], result[picked]] = [result[picked], result[index]];
  }
  return result;
}

/** Resolve one run from the immutable published schedule without changing its candidate pool. */
export function selectTeacherSessionCaseIds(
  publication: ValidatedTeacherPublication,
  random: () => number = Math.random,
): readonly string[] {
  const { schedule } = publication;
  if (schedule.kind === 'fixed') return [...schedule.caseIds];
  const cases = new Map(publication.edition.cases.map((question) => [question.id, question]));
  const selected = (['otc', 'prescription'] as const).flatMap((kind) =>
    shuffled(schedule.caseIds.filter((id) => cases.get(id)?.kind === kind), random).slice(0, schedule.counts[kind]));
  return shuffled(selected, random);
}

/** Verify a caller-resolved case sequence. No schedule is selected or drawn here. */
export function resolveTeacherSessionCases(
  publication: ValidatedTeacherPublication,
  selectedCaseIds: readonly string[],
): readonly SimulationCase[] {
  const { edition, schedule } = publication;
  const all = new Map(edition.cases.map((question) => [question.id, question]));
  const candidates = new Map(schedule.caseIds.map((id) => [id, all.get(id)!]));
  const ids = caseIdList(selectedCaseIds, candidates, '$.session.caseIds');
  if (schedule.kind === 'fixed') {
    if (ids.length !== schedule.caseIds.length || ids.some((id, i) => id !== schedule.caseIds[i]))
      issue('$.session.caseIds', 'fixed_case_sequence', 'Session must preserve the supplied fixed list and order');
  } else {
    const actual = countsFor(ids, candidates);
    for (const kind of kinds)
      if (actual[kind] !== schedule.counts[kind])
        issue('$.session.caseIds', 'case_count', `Expected ${schedule.counts[kind]} ${kind} cases, got ${actual[kind]}`);
  }
  return Object.freeze(ids.map((id) => candidates.get(id)!));
}
