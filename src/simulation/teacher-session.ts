import { aggregateScores, scoreAnswer } from './engine';
import type { ScoredQuestion, ScoringResult, SimulationCase, SimulationEdition, StudentAnswer } from './model';
import { assessmentEntryAllowed, resolveTeacherSessionCases, type ValidatedTeacherPublication } from './teacher-publication';
import { SimulationValidationError } from './validation';

export interface TeacherVersionReference {
  readonly schemaVersion: SimulationEdition['schemaVersion'];
  readonly version: string;
  readonly rulesVersion: SimulationEdition['rulesVersion'];
  readonly taxonomyVersion: string;
  readonly layoutVersion: SimulationEdition['pharmacy']['layoutVersion'];
}

type MedicineAnswer = Extract<StudentAnswer, { kind: 'medicines' }>;
type Blocked = Extract<ScoringResult, { status: 'blocked' }>;

export interface TeacherAttempt {
  readonly caseId: string;
  readonly answer: MedicineAnswer;
  readonly scoring: ScoredQuestion;
}

export interface TeacherSession {
  readonly publication: ValidatedTeacherPublication;
  readonly version: TeacherVersionReference;
  readonly studentName: string;
  readonly cases: readonly SimulationCase[];
  readonly activeIndex: number;
  readonly draft: MedicineAnswer | null;
  readonly attempts: readonly TeacherAttempt[];
}

export type TeacherSessionEvent =
  | { readonly type: 'draft'; readonly caseId: string; readonly answer: StudentAnswer | null }
  | { readonly type: 'submit'; readonly caseId: string; readonly elapsedSeconds: number }
  | { readonly type: 'next'; readonly caseId: string };

export type TeacherSessionTransition =
  | { readonly status: 'updated'; readonly session: TeacherSession }
  | {
      readonly status: 'ignored';
      readonly reason: 'finished' | 'stale_case' | 'already_submitted' | 'submit_first';
      readonly session: TeacherSession;
    }
  | { readonly status: 'blocked'; readonly result: Blocked; readonly session: TeacherSession };

/** The caller supplies an explicit validated sequence after selecting a product schedule. */
export function createTeacherSession(
  publication: ValidatedTeacherPublication,
  studentName: string,
  selectedCaseIds: readonly string[],
): TeacherSession {
  if (!assessmentEntryAllowed(publication, 'teacher-assessment')) throw new SimulationValidationError('$.entryMode', 'mode', '此考卷僅供個人藥局使用。');
  const name = studentName.trim();
  if (!name) throw new SimulationValidationError('$.session.studentName', 'required', 'Student name is required');
  const cases = resolveTeacherSessionCases(publication, selectedCaseIds);
  const { schemaVersion, version, rulesVersion, taxonomy, pharmacy } = publication.edition;
  return {
    publication,
    version: { schemaVersion, version, rulesVersion, taxonomyVersion: taxonomy.taxonomyVersion, layoutVersion: pharmacy.layoutVersion },
    studentName: name, cases, activeIndex: 0, draft: null, attempts: [],
  };
}

export function currentTeacherCase(session: TeacherSession): SimulationCase | undefined {
  return session.cases[session.activeIndex];
}

export function transitionTeacherSession(session: TeacherSession, event: TeacherSessionEvent): TeacherSessionTransition {
  const current = currentTeacherCase(session);
  if (!current) return { status: 'ignored', reason: 'finished', session };
  if (event.caseId !== current.id) return { status: 'ignored', reason: 'stale_case', session };
  const submitted = session.attempts.length > session.activeIndex;
  if (event.type === 'next') {
    if (!submitted) return { status: 'ignored', reason: 'submit_first', session };
    return { status: 'updated', session: { ...session, activeIndex: session.activeIndex + 1, draft: null } };
  }
  if (submitted) return { status: 'ignored', reason: 'already_submitted', session };
  if (event.type === 'draft') {
    if (event.answer?.kind === 'unavailable')
      return { status: 'blocked', result: { status: 'blocked', reason: 'unavailable_not_allowed' }, session };
    const draft = event.answer ? { kind: 'medicines' as const, medicineIds: [...event.answer.medicineIds] } : null;
    return { status: 'updated', session: { ...session, draft } };
  }

  const answer = session.draft;
  if (!answer) return { status: 'blocked', result: { status: 'blocked', reason: 'empty_answer' }, session };
  const result = scoreAnswer(current, session.publication.edition.pharmacy, answer, event.elapsedSeconds);
  if (result.status === 'blocked') return { status: 'blocked', result, session };
  return {
    status: 'updated',
    session: {
      ...session,
      draft: null,
      attempts: [...session.attempts, { caseId: current.id, answer: { ...answer, medicineIds: [...answer.medicineIds] }, scoring: result }],
    },
  };
}

export function summarizeTeacherSession(session: TeacherSession) {
  return {
    version: session.version,
    studentName: session.studentName,
    plannedQuestions: session.cases.length,
    complete: session.attempts.length === session.cases.length,
    totals: aggregateScores(session.attempts.map(({ scoring }) => scoring)),
    review: session.attempts.map((attempt, i) => ({ question: session.cases[i], ...attempt })),
  };
}
