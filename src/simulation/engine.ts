import { prescriptionAnswerIds } from './model';
import type {
  AvailableInventory, FeasibilityResult, MedicineReference, OtcCase,
  PharmacySnapshot, PrescriptionIdentity, QuestionTiming, SafetyReason, SafetyResult,
  ScoredQuestion, ScoringResult, SimulationCase, StudentAnswer,
} from './model';

export function availableInventory(snapshot: PharmacySnapshot): AvailableInventory {
  const available = new Set(snapshot.racks.flatMap(({ placements }) =>
    placements.filter(({ selectable }) => selectable).map(({ medicineId }) => medicineId),
  ));
  return new Map(snapshot.medicines.filter(({ id }) => available.has(id)).map((medicine) => [medicine.id, medicine]));
}

export function checkSafety(question: SimulationCase, medicine: MedicineReference): SafetyResult {
  if (question.kind === 'prescription') return { status: 'eligible' };

  const violations: SafetyReason[] = [];
  const unknown: SafetyReason[] = [];
  if (question.allergyDrugClassIds.length) {
    if (!medicine.drugClassId) unknown.push('missing_drug_class');
    else if (question.allergyDrugClassIds.includes(medicine.drugClassId)) violations.push('allergy_match');
  }
  if (question.pregnancy !== 'no' && medicine.pregnancyStatus !== 'allowed') {
    if (question.pregnancy === 'yes' && medicine.pregnancyStatus === 'contraindicated')
      violations.push('pregnancy_contraindicated');
    else unknown.push('pregnancy_data_insufficient');
  }
  if (violations.length) return { status: 'ineligible', reasons: violations };
  if (unknown.length) return { status: 'indeterminate', reasons: unknown };
  return { status: 'eligible' };
}

function prescriptionMismatches(actual: PrescriptionIdentity, expected: PrescriptionIdentity) {
  const mismatches: (keyof PrescriptionIdentity)[] = [];
  const name = (value: string) => value.trim().toLowerCase();
  const strength = (value: string) => value.replace(/\s/g, '').toLowerCase();
  if (name(actual.genericName) !== name(expected.genericName)) mismatches.push('genericName');
  if (strength(actual.strength) !== strength(expected.strength)) mismatches.push('strength');
  if (actual.dosageFormId !== expected.dosageFormId) mismatches.push('dosageFormId');
  return mismatches;
}

function prescriptionTargets(question: Extract<SimulationCase, { kind: 'prescription' }>, snapshot: PharmacySnapshot) {
  const byId = new Map(snapshot.medicines.map((medicine) => [medicine.id, medicine]));
  const ids = prescriptionAnswerIds(question);
  const targets = ids.flatMap((id) => {
    const medicine = byId.get(id);
    return medicine && completePrescriptionIdentity(medicine) ? [medicine] : [];
  });
  return { targets, incomplete: ids.filter((id) => !targets.some((target) => target.id === id)) };
}

function completePrescriptionIdentity(medicine: MedicineReference) {
  return [medicine.genericName, medicine.strength, medicine.dosageFormId]
    .every((field) => typeof field === 'string' && field.trim());
}

/** Three-field equality partitions medicines into equivalence groups. Consume each ID once. */
function matchPrescription(targets: readonly MedicineReference[], selected: readonly MedicineReference[]) {
  const remaining = new Map([...selected].sort((a, b) => a.id.localeCompare(b.id)).map((item) => [item.id, item]));
  const matchedMedicineIds: string[] = [];
  const missingMedicineIds: string[] = [];
  for (const target of targets) {
    const match = [...remaining.values()].find((item) => prescriptionMismatches(item, target).length === 0);
    if (match) {
      matchedMedicineIds.push(match.id);
      remaining.delete(match.id);
    } else missingMedicineIds.push(target.id);
  }
  return { matchedMedicineIds, missingMedicineIds, extraMedicineIds: [...remaining.keys()] };
}

function otcCandidates(question: OtcCase, medicines: readonly MedicineReference[]) {
  const required = [...new Set(question.requiredIndicationIds)].sort();
  const bits = new Map(required.map((id, i) => [id, 1n << BigInt(i)]));
  const target = (1n << BigInt(required.length)) - 1n;
  const candidates = medicines.map((medicine) => ({
    id: medicine.id,
    safety: checkSafety(question, medicine),
    mask: medicine.indicationIds?.reduce((mask, id) => mask | (bits.get(id) ?? 0n), 0n),
  }));
  return { bits, target, candidates };
}

/** Find the exact minimum without enumerating all subsets of independent labels. */
function minimumCover(masks: readonly bigint[], target: bigint, limit: number): number | undefined {
  if (target === 0n) return 0;
  const distinct = [...new Set(masks)].filter((mask) => mask !== 0n);
  const byLabel: { bit: bigint; options: bigint[] }[] = [];
  for (let remaining = target; remaining !== 0n; remaining &= remaining - 1n) {
    const bit = remaining & -remaining;
    const options = distinct.filter((mask) => (mask & bit) !== 0n);
    if (!options.length) return undefined;
    byLabel.push({ bit, options });
  }
  byLabel.sort((a, b) => a.options.length - b.options.length);
  const memo = new Map<string, number>();

  function cover(remaining: bigint, budget: number): number {
    if (remaining === 0n) return 0;
    if (budget <= 0) return Infinity;
    const key = `${remaining}:${budget}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    const { options } = byLabel.find(({ bit }) => (remaining & bit) !== 0n)!;
    let best = Infinity;
    for (const mask of options) {
      const count = 1 + cover(remaining & ~mask, Math.min(budget - 1, best - 2));
      if (count < best) best = count;
      if (best === 1) break;
    }
    memo.set(key, best);
    return best;
  }

  const result = cover(target, limit);
  return Number.isFinite(result) ? result : undefined;
}

export function evaluateFeasibility(
  question: SimulationCase,
  snapshot: PharmacySnapshot,
): FeasibilityResult {
  const available = [...availableInventory(snapshot).values()];
  if (question.kind === 'prescription') {
    const { targets, incomplete } = prescriptionTargets(question, snapshot);
    if (incomplete.length) return { status: 'indeterminate', medicineIds: incomplete };
    const known = available.filter(completePrescriptionIdentity);
    const { missingMedicineIds } = matchPrescription(targets, known);
    if (!missingMedicineIds.length) return { status: 'solvable', minimumMedicines: targets.length };
    const unknown = available.filter((medicine) => !completePrescriptionIdentity(medicine));
    if (unknown.length >= missingMedicineIds.length)
      return { status: 'indeterminate', medicineIds: unknown.map(({ id }) => id) };
    return question.answerMedicineIds ? { status: 'unsolvable', missingMedicineIds } : { status: 'unsolvable' };
  }

  const { target, candidates } = otcCandidates(question, available);
  if (target === 0n) return { status: 'indeterminate', medicineIds: [] };
  const known: bigint[] = [];
  const possible: { id: string; mask: bigint }[] = [];
  for (const { id, safety, mask } of candidates) {
    if (safety.status === 'ineligible' || mask === 0n) continue;
    if (safety.status === 'eligible' && mask !== undefined) known.push(mask);
    else possible.push({ id, mask: mask ?? target });
  }
  const minimum = minimumCover(known, target, question.maxDistinctMedicines);
  if (minimum !== undefined) return { status: 'solvable', minimumMedicines: minimum };
  const optimistic = minimumCover(
    [...known, ...possible.map(({ mask }) => mask)], target, question.maxDistinctMedicines,
  );
  return optimistic === undefined
    ? { status: 'unsolvable' }
    : { status: 'indeterminate', medicineIds: possible.map(({ id }) => id).sort() };
}

export function elapsedSeconds({ readyAtMs, submittedAtMs }: QuestionTiming): number {
  const result = (submittedAtMs - readyAtMs) / 1000;
  if (![readyAtMs, submittedAtMs, result].every(Number.isFinite) || result < 0)
    throw new RangeError('Invalid question timing');
  return result;
}

function validTime(elapsed: number, target: number) {
  return Number.isFinite(elapsed) && elapsed >= 0 && Number.isFinite(target) && target > 0;
}

export function calculateSpeedScore(elapsed: number, target: number): number {
  if (!validTime(elapsed, target)) throw new RangeError('Invalid elapsed or target seconds');
  return elapsed <= target ? 20 : 20 * Math.max(0, 1 - (elapsed - target) / target);
}

export function calculateQuestionScore(accuracy: number, speedScore: number): number {
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100 ||
      !Number.isFinite(speedScore) || speedScore < 0 || speedScore > 20)
    throw new RangeError('Invalid accuracy or speed score');
  return 0.8 * accuracy + speedScore;
}

export function aggregateScores(results: readonly ScoredQuestion[]) {
  const rawScore = results.reduce((sum, result) => sum + result.score, 0);
  const maximumScore = results.length * 100;
  return {
    questions: results.length,
    rawScore,
    maximumScore,
    percentage: maximumScore ? (rawScore / maximumScore) * 100 : null,
    accuracy: results.length ? results.reduce((sum, result) => sum + result.accuracy, 0) / results.length : null,
    elapsedSeconds: results.reduce((sum, result) => sum + result.elapsedSeconds, 0),
  };
}

function needsScoringData(safety: SafetyResult, hasIndications: boolean) {
  return safety.status === 'indeterminate' || (safety.status === 'eligible' && !hasIndications);
}

export function incompleteScoringMedicineIds(question: SimulationCase, inventory: AvailableInventory): string[] {
  if (question.kind !== 'otc') return [];
  return [...inventory.values()]
    .filter((medicine) => needsScoringData(checkSafety(question, medicine), medicine.indicationIds !== undefined))
    .map(({ id }) => id)
    .sort();
}

export function scoreAnswer(
  question: SimulationCase,
  snapshot: PharmacySnapshot,
  answer: StudentAnswer,
  elapsed: number,
): ScoringResult {
  if (!validTime(elapsed, question.targetSeconds)) return { status: 'blocked', reason: 'invalid_time' };
  const finish = (accuracy: number, detail: ScoredQuestion['detail']): ScoredQuestion => {
    const speedScore = question.kind === 'prescription' && question.answerMedicineIds && accuracy === 0
      ? 0 : calculateSpeedScore(elapsed, question.targetSeconds);
    return {
      status: 'scored', accuracy, speedScore, score: calculateQuestionScore(accuracy, speedScore),
      elapsedSeconds: elapsed, detail,
    };
  };

  if (answer.kind === 'unavailable') {
    if (snapshot.source === 'teacher') return { status: 'blocked', reason: 'unavailable_not_allowed' };
    const feasibility = evaluateFeasibility(question, snapshot);
    if (feasibility.status === 'indeterminate')
      return { status: 'blocked', reason: 'insufficient_data', medicineIds: feasibility.medicineIds };
    return finish(feasibility.status === 'unsolvable' ? 100 : 0, {
      kind: 'unavailable', feasibility: feasibility.status,
    });
  }

  const ids = [...new Set(answer.medicineIds)].sort();
  if (ids.length === 0) return { status: 'blocked', reason: 'empty_answer' };
  if (ids.length > (question.kind === 'otc' ? question.maxDistinctMedicines : question.answerMedicineIds ? Infinity : 1))
    return { status: 'blocked', reason: 'item_limit' };
  const stock = availableInventory(snapshot);
  const selected: MedicineReference[] = [];
  const unavailable: string[] = [];
  for (const id of ids) {
    const medicine = stock.get(id);
    if (medicine) selected.push(medicine);
    else unavailable.push(id);
  }
  if (unavailable.length) return { status: 'blocked', reason: 'not_available', medicineIds: unavailable };

  if (question.kind === 'prescription') {
    const { targets, incomplete } = prescriptionTargets(question, snapshot);
    const unknown = selected.filter((medicine) => !completePrescriptionIdentity(medicine)).map(({ id }) => id);
    if (incomplete.length || unknown.length)
      return { status: 'blocked', reason: 'insufficient_data', medicineIds: [...incomplete, ...unknown] };
    if (question.answerMedicineIds) {
      const match = matchPrescription(targets, selected);
      const exact = !match.missingMedicineIds.length && !match.extraMedicineIds.length;
      return finish(exact ? 100 : 0, { kind: 'prescription_set', ...match });
    }
    const mismatches = prescriptionMismatches(selected[0], targets[0]);
    return finish(mismatches.length ? 0 : 100, { kind: 'prescription', mismatches });
  }

  const { bits, candidates } = otcCandidates(question, selected);
  if (bits.size === 0) return { status: 'blocked', reason: 'insufficient_data' };
  const masks: bigint[] = [];
  const incomplete: string[] = [];
  const ineligible: Extract<ScoredQuestion['detail'], { kind: 'otc' }>['ineligible'][number][] = [];
  for (const { id, mask, safety } of candidates) {
    if (safety.status === 'ineligible') ineligible.push({ medicineId: id, reasons: safety.reasons });
    else if (safety.status === 'eligible' && mask !== undefined) masks.push(mask);
    else incomplete.push(id);
  }
  if (incomplete.length) return { status: 'blocked', reason: 'insufficient_data', medicineIds: incomplete };

  const union = masks.reduce((result, mask) => result | mask, 0n);
  const covered: string[] = [];
  const missing: string[] = [];
  for (const [id, bit] of bits) ((union & bit) ? covered : missing).push(id);
  // The selected eligible items themselves give a cover, so a finite minimum always exists here.
  const minimum = minimumCover(masks, union, masks.length)!;
  const redundant = masks.length - minimum;
  const baseAccuracy = (covered.length / bits.size) * 100;
  return finish(Math.max(0, baseAccuracy - 10 * redundant), {
    kind: 'otc', covered, missing, ineligible, baseAccuracy,
    minimumMedicines: minimum, redundantMedicines: redundant,
  });
}
