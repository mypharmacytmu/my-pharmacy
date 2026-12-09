import type { Game, RackId } from '../model';
import { aggregateScores, elapsedSeconds } from '../simulation/engine';
import type { PharmacySnapshot, ScoredQuestion, SimulationCase, StudentAnswer, TeachingTaxonomy } from '../simulation/model';
import { transitionPersonalSession, type PersonalSession, type PersonalSessionEvent } from '../simulation/personal-session';
import { summarizeTeacherSession, transitionTeacherSession, type TeacherSession } from '../simulation/teacher-session';

export type OperationRun =
  | {
      mode: 'personal'; session: PersonalSession; scene: Game; taxonomy: TeachingTaxonomy;
      experience?: 'random-practice' | 'assessment'; assessmentCode?: string;
    }
  | { mode: 'teacher'; session: TeacherSession; scene: Game };

export type OperationEvent = PersonalSessionEvent;

export function snapshotScene(snapshot: PharmacySnapshot, personal?: Game): Game {
  const visuals = new Map(personal?.catalog.map((medicine) => [medicine.id, medicine]));
  const visibleIds = new Set(snapshot.racks.flatMap(({ placements }) => placements.map(({ medicineId }) => medicineId)));
  return {
    layout: snapshot.layoutVersion,
    catalog: snapshot.medicines.filter(({ id }) => visibleIds.has(id)).map((medicine) => {
      const art = visuals.get(medicine.id);
      return {
        ...(art && structuredClone(art)), id: medicine.id, genericName: medicine.genericName,
        strength: medicine.strength, dosageFormId: medicine.dosageFormId,
        ...(medicine.image && { image: medicine.image }),
      };
    }),
    racks: snapshot.racks.map(({ rackId, placements }) => ({
      id: rackId as RackId, name: personal?.racks.find(({ id }) => id === rackId)?.name ?? '',
      items: Object.fromEntries(placements.map(({ slotIndex, medicineId }) => [slotIndex, medicineId])),
    })),
  };
}

export function operationSnapshot(run: OperationRun) {
  return run.mode === 'personal' ? run.session.plan.snapshot : run.session.publication.edition.pharmacy;
}

export function operationQuestion(run: OperationRun): SimulationCase | undefined {
  const index = run.session.activeIndex;
  return run.mode === 'personal' ? run.session.plan.cases[index]?.question : run.session.cases[index];
}

export function operationCases(run: OperationRun): readonly SimulationCase[] {
  return run.mode === 'personal' ? run.session.plan.cases.map(({ question }) => question) : run.session.cases;
}

export function operationTransition(run: OperationRun, event: OperationEvent) {
  if (run.mode === 'personal') {
    const result = transitionPersonalSession(run.session, event);
    if (result.status === 'updated') return { run: { ...run, session: result.session } };
    if (result.status === 'blocked') return { run, blocked: result.result.reason };
    return { run };
  }
  const result = transitionTeacherSession(run.session, event);
  if (result.status === 'updated') return { run: { ...run, session: result.session } };
  if (result.status === 'blocked') return { run, blocked: result.result.reason };
  return { run };
}

export function operationAttempts(run: OperationRun) {
  if (run.mode === 'personal') {
    return run.session.attempts.map(({ caseId, answer, feedback, notice }, index) => ({
      question: run.session.plan.cases[index].question,
      caseId, answer, scoring: feedback.scoring, feedback, notice,
    }));
  }
  return summarizeTeacherSession(run.session).review.map((attempt) => ({
    ...attempt, feedback: undefined, notice: undefined,
  }));
}

export function operationTotals(run: OperationRun, results: readonly ScoredQuestion[]) {
  return run.mode === 'teacher' ? summarizeTeacherSession(run.session).totals : aggregateScores(results);
}

export function selectableSlot(snapshot: PharmacySnapshot, rackId: RackId, slotIndex: number): string | undefined {
  return snapshot.racks.find((rack) => rack.rackId === rackId)?.placements.find(
    (placement) => placement.selectable && placement.slotIndex === slotIndex,
  )?.medicineId;
}

export function addDraftMedicine(draft: StudentAnswer | null, id: string, question: SimulationCase): StudentAnswer {
  const ids = draft?.kind === 'medicines' ? draft.medicineIds : [];
  if (ids.includes(id)) return { kind: 'medicines', medicineIds: ids };
  return { kind: 'medicines', medicineIds: question.kind === 'prescription' && !question.answerMedicineIds ? [id] : [...ids, id] };
}

/** Wall time advances during sleep. Backward adjustments hold the high-water mark until it catches up. */
export function questionClock(now: () => number = Date.now) {
  const readyAtMs = now();
  let latest = readyAtMs;
  return () => {
    const sampled = now();
    if (!Number.isFinite(sampled) || !Number.isFinite(readyAtMs)) return NaN;
    latest = Math.max(latest, sampled);
    return elapsedSeconds({ readyAtMs, submittedAtMs: latest });
  };
}
