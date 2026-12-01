import { scoreAnswer } from './engine';
import type { FeasibilityResult, ScoredQuestion, ScoringResult, StudentAnswer } from './model';
import type { PersonalPracticePlan, PlannedPersonalCase } from './personal-practice';

export const unavailableNotice = '你的藥局好像什麼都沒賣！';

type LearningReason = 'coverage_gap' | 'safety_violation' | 'redundant_items' |
  'stock_cannot_fully_supply' | 'unavailable_despite_solution' | 'correct_unavailable' | 'rx_mismatch';

export interface PersonalFeedback {
  readonly scoring: ScoredQuestion;
  readonly supply: Extract<FeasibilityResult, { status: 'solvable' | 'unsolvable' }>;
  readonly learning: {
    readonly requiredIndicationIds: readonly string[];
    readonly coveredIndicationIds: readonly string[];
    readonly missingIndicationIds: readonly string[];
    readonly safetyViolations: Extract<ScoredQuestion['detail'], { kind: 'otc' }>['ineligible'];
    readonly redundantMedicines: number;
    readonly reasons: readonly LearningReason[];
  };
}

export function buildPersonalFeedback(item: PlannedPersonalCase, scoring: ScoredQuestion): PersonalFeedback {
  const required = item.question.kind === 'otc' ? [...item.question.requiredIndicationIds].sort() : [];
  const detail = scoring.detail;
  const selection = detail.kind === 'otc' ? detail : undefined;
  const reasons: LearningReason[] = [];
  if (item.feasibility.status === 'unsolvable') reasons.push('stock_cannot_fully_supply');
  if (detail.kind === 'unavailable') {
    reasons.push(detail.feasibility === 'unsolvable' ? 'correct_unavailable' : 'unavailable_despite_solution');
  }
  if (detail.kind === 'prescription' && detail.mismatches.length) reasons.push('rx_mismatch');
  if (selection?.missing.length) reasons.push('coverage_gap');
  if (selection?.ineligible.length) reasons.push('safety_violation');
  if (selection?.redundantMedicines) reasons.push('redundant_items');
  return {
    scoring,
    supply: item.feasibility,
    learning: {
      requiredIndicationIds: required,
      coveredIndicationIds: selection?.covered ?? [],
      missingIndicationIds: selection?.missing ?? required,
      safetyViolations: selection?.ineligible ?? [],
      redundantMedicines: selection?.redundantMedicines ?? 0,
      reasons,
    },
  };
}

type ReadyPlan = Extract<PersonalPracticePlan, { status: 'ready' }>;
export interface PersonalAttempt {
  readonly caseId: string;
  readonly answer: StudentAnswer;
  readonly feedback: PersonalFeedback;
  readonly notice?: typeof unavailableNotice;
}

export interface PersonalSession {
  readonly plan: ReadyPlan;
  readonly activeIndex: number;
  readonly draft: StudentAnswer | null;
  readonly attempts: readonly PersonalAttempt[];
  readonly unavailableSubmissions: number;
}

export type PersonalSessionEvent =
  | { readonly type: 'draft'; readonly caseId: string; readonly answer: StudentAnswer | null }
  | { readonly type: 'submit'; readonly caseId: string; readonly elapsedSeconds: number }
  | { readonly type: 'next'; readonly caseId: string };

export type PersonalSessionTransition =
  | { readonly status: 'updated'; readonly session: PersonalSession }
  | {
      readonly status: 'ignored';
      readonly reason: 'finished' | 'stale_case' | 'already_submitted' | 'submit_first';
      readonly session: PersonalSession;
    }
  | { readonly status: 'blocked'; readonly result: Extract<ScoringResult, { status: 'blocked' }>; readonly session: PersonalSession };

export function createPersonalSession(plan: ReadyPlan): PersonalSession {
  return { plan, activeIndex: 0, draft: null, attempts: [], unavailableSubmissions: 0 };
}

function copyAnswer(answer: StudentAnswer): StudentAnswer {
  return answer.kind === 'medicines'
    ? { kind: 'medicines', medicineIds: [...answer.medicineIds] }
    : { kind: 'unavailable' };
}

export function transitionPersonalSession(session: PersonalSession, event: PersonalSessionEvent): PersonalSessionTransition {
  const current = session.plan.cases[session.activeIndex];
  if (!current) return { status: 'ignored', reason: 'finished', session };
  if (event.caseId !== current.question.id) return { status: 'ignored', reason: 'stale_case', session };
  const submitted = session.attempts.length > session.activeIndex;
  if (event.type === 'next') {
    if (!submitted) return { status: 'ignored', reason: 'submit_first', session };
    return { status: 'updated', session: { ...session, activeIndex: session.activeIndex + 1, draft: null } };
  }
  if (submitted) return { status: 'ignored', reason: 'already_submitted', session };
  if (event.type === 'draft') {
    return { status: 'updated', session: { ...session, draft: event.answer && copyAnswer(event.answer) } };
  }

  const answer = session.draft;
  if (!answer) return { status: 'blocked', result: { status: 'blocked', reason: 'empty_answer' }, session };
  const result = scoreAnswer(current.question, session.plan.snapshot, answer, event.elapsedSeconds);
  if (result.status === 'blocked') return { status: 'blocked', result, session };
  const unavailableSubmissions = session.unavailableSubmissions + Number(answer.kind === 'unavailable');
  const attempt: PersonalAttempt = {
    caseId: event.caseId,
    answer: copyAnswer(answer),
    feedback: buildPersonalFeedback(current, result),
    ...(answer.kind === 'unavailable' && unavailableSubmissions > 2 && { notice: unavailableNotice }),
  };
  return {
    status: 'updated',
    session: { ...session, draft: null, unavailableSubmissions, attempts: [...session.attempts, attempt] },
  };
}
