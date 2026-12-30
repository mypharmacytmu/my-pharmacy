import { c05Positions } from '../c05';
import { identity, positions, slots, type Game } from '../model';
import { availableInventory, evaluateFeasibility, incompleteScoringMedicineIds } from './engine';
import { prescriptionAnswerIds } from './model';
import type {
  FeasibilityResult, MedicineReference, PharmacySnapshot, SimulationCase, SimulationEdition,
} from './model';
import { SimulationValidationError, validateSimulationEdition } from './validation';
import { assessmentEntryAllowed, resolveTeacherSessionCases, type ValidatedTeacherPublication } from './teacher-publication';

/** Published teaching content. Contains no pharmacy or student stock. */
export interface PersonalCaseSource extends Pick<SimulationEdition,
  'schemaVersion' | 'version' | 'rulesVersion' | 'taxonomy' | 'cases'> {
  readonly medicines: readonly MedicineReference[];
}

type CaseKind = SimulationCase['kind'];
export type PracticeCounts = Readonly<Record<CaseKind, number>>;

export interface PersonalPracticeConfig {
  readonly version: string;
  readonly sourceVersion: string;
  readonly taxonomyVersion: string;
  /** Current format: published, active cases that allow personal practice. */
  readonly eligibleCaseIds?: readonly string[];
  /** @deprecated Compatibility with already-published practice resources. */
  readonly approvedCaseIds?: readonly string[];
  /** @deprecated New practice lists always plan 4 OTC and 2 RX. */
  readonly targetCounts?: PracticeCounts;
}

/** A caller supplies explicit teaching ID bindings for this student's catalogue. */
export interface PersonalMedicineMappings {
  readonly sourceVersion: string;
  readonly taxonomyVersion: string;
  readonly bindings: readonly {
    readonly medicineId: string;
    readonly teachingMedicineId: string;
  }[];
}

export interface PlannedPersonalCase {
  readonly question: SimulationCase;
  readonly feasibility: Extract<FeasibilityResult, { status: 'solvable' | 'unsolvable' }>;
  /** Original source reference before binding it into the student snapshot namespace. */
  readonly sourceAnswerMedicineId?: string;
}

export interface PersonalCaseDiagnostic {
  readonly caseId: string;
  readonly kind: CaseKind;
  readonly reason: 'feasibility_indeterminate' | 'unscorable_medicines';
  readonly medicineIds: readonly string[];
}

interface PlanSummary {
  readonly practiceVersion: string;
  readonly sourceVersion: string;
  readonly taxonomyVersion: string;
  readonly planned: PracticeCounts;
  readonly actual: PracticeCounts;
  readonly shortfalls: readonly {
    readonly kind: CaseKind;
    readonly missing: number;
    readonly reason: 'insufficient_eligible_cases' | 'insufficient_scoring_data';
  }[];
  readonly diagnostics: readonly PersonalCaseDiagnostic[];
}

export type PersonalPracticePlan =
  | (PlanSummary & {
      readonly status: 'ready';
      readonly snapshot: PharmacySnapshot;
      readonly cases: readonly [PlannedPersonalCase, ...PlannedPersonalCase[]];
    })
  | (PlanSummary & { readonly status: 'cannot_start'; readonly reason: 'no_eligible_cases' });

function invalid(path: string, code: string, message: string): never {
  throw new SimulationValidationError(path, code, message);
}

export function validatePersonalCaseSource(source: PersonalCaseSource): PersonalCaseSource {
  if (!source || typeof source !== 'object')
    invalid('$.source', 'type', 'Expected reviewed case source');
  if (source.cases?.some((question) => question.kind === 'otc' && question.reviewedAnswerMedicineIds))
    invalid('$.source.cases', 'uncompiled_answer', 'Reviewed-product cases must be compiled before student practice');
  const { medicines, ...edition } = source;
  validateSimulationEdition({
    ...edition,
    pharmacy: { source: 'personal', layoutVersion: 'c05', medicines, racks: [] },
  });
  return source;
}

export function validatePersonalPracticeConfig(config: PersonalPracticeConfig, source: PersonalCaseSource): void {
  if (typeof config?.version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(config.version))
    invalid('$.practice.version', 'id', 'Expected a stable practice list version');
  if (config.sourceVersion !== source.version)
    invalid('$.practice.sourceVersion', 'reference', 'Practice list and case source versions differ');
  if (config.taxonomyVersion !== source.taxonomy.taxonomyVersion)
    invalid('$.practice.taxonomyVersion', 'reference', 'Practice list and taxonomy versions differ');
  const field = config.eligibleCaseIds ? 'eligibleCaseIds' : 'approvedCaseIds';
  const caseIds = config.eligibleCaseIds ?? config.approvedCaseIds;
  if (!Array.isArray(caseIds))
    invalid(`$.practice.${field}`, 'type', 'Expected an array of eligible case IDs');
  const cases = new Map(source.cases.map((question) => [question.id, question]));
  const seen = new Set<string>();
  for (const [i, caseId] of caseIds.entries()) {
    const path = `$.practice.${field}[${i}]`;
    const question = cases.get(caseId);
    if (!question) invalid(path, 'reference', 'Case does not exist in the pinned source');
    if (!question.allowPersonalPractice) invalid(path, 'closed_case', 'Case is not open for personal practice');
    if (seen.has(caseId)) invalid(path, 'duplicate', 'Duplicate eligible case');
    seen.add(caseId);
  }
  if (!config.eligibleCaseIds) for (const kind of ['otc', 'prescription'] as const) {
    const count = config.targetCounts?.[kind];
    if (!Number.isSafeInteger(count) || count! < 0)
      invalid('$.practice.targetCounts.' + kind, 'count', 'Expected a nonnegative integer');
  }
}

function buildSnapshot(game: Game, source: PersonalCaseSource, mappings: PersonalMedicineMappings): {
  snapshot: PharmacySnapshot;
  answerIds: ReadonlyMap<string, string>;
} {
  if (mappings?.sourceVersion !== source.version)
    invalid('$.mappings.sourceVersion', 'reference', 'Mapping and case source versions differ');
  if (mappings.taxonomyVersion !== source.taxonomy.taxonomyVersion)
    invalid('$.mappings.taxonomyVersion', 'reference', 'Mapping and taxonomy versions differ');
  if (!Array.isArray(mappings.bindings))
    invalid('$.mappings.bindings', 'type', 'Expected an array of explicit bindings');

  const layoutVersion = game.layout ?? 'legacy';
  const visibleRacks = new Set<string>((layoutVersion === 'c05' ? c05Positions : positions).map(({ id }) => id));
  const catalogue = new Map(game.catalog.map((medicine) => [medicine.id, medicine]));
  if (catalogue.size !== game.catalog.length) invalid('$.game.catalog', 'duplicate', 'Duplicate student medicine ID');
  const reference = new Map(source.medicines.map((medicine) => [medicine.id, medicine]));
  const bindings = new Map<string, MedicineReference>();
  for (const [i, binding] of mappings.bindings.entries()) {
    const path = `$.mappings.bindings[${i}]`;
    const medicine = catalogue.get(binding?.medicineId);
    const reviewed = reference.get(binding?.teachingMedicineId);
    if (!medicine) invalid(path + '.medicineId', 'reference', 'Student medicine does not exist');
    if (!reviewed) invalid(path + '.teachingMedicineId', 'reference', 'Reviewed medicine does not exist');
    if (bindings.has(medicine.id)) invalid(path + '.medicineId', 'duplicate', 'Duplicate medicine mapping');
    // Identity verifies an authored binding, never creates one.
    if (identity(medicine) !== identity(reviewed))
      invalid(path, 'identity_mismatch', 'Medicine changed or the approved binding has a different identity');
    bindings.set(medicine.id, reviewed);
  }

  const stocked = new Set<string>();
  const seenRacks = new Set<string>();
  const racks: PharmacySnapshot['racks'][number][] = [];
  for (const [index, rack] of game.racks.entries()) {
    // RX-03 is retained by scene switching but is not visible in the legacy layout.
    if (layoutVersion === 'legacy' && rack.id === 'RX-03') continue;
    const path = `$.game.racks[${index}]`;
    if (!visibleRacks.has(rack.id)) invalid(path + '.id', 'reference', 'Rack is outside the active layout');
    if (seenRacks.has(rack.id)) invalid(path + '.id', 'duplicate', 'Duplicate rack');
    seenRacks.add(rack.id);
    const placements = Object.entries(rack.items).map(([key, medicineId]) => {
      const slotIndex = Number(key);
      if (String(slotIndex) !== key || !Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length)
        invalid(path + '.items.' + key, 'slot', 'Slot does not exist in the active layout');
      if (!catalogue.has(medicineId)) invalid(path + '.items.' + key, 'reference', 'Placed medicine does not exist');
      stocked.add(medicineId);
      return { slotIndex, medicineId, selectable: true };
    });
    racks.push({ rackId: rack.id, placements });
  }

  const medicines: MedicineReference[] = [...stocked].map((id) => {
    const { genericName, strength, dosageFormId } = catalogue.get(id)!;
    const reviewed = bindings.get(id);
    const image = reviewed?.image ?? reference.get(id)?.image ?? catalogue.get(id)!.image;
    return {
      id, genericName, strength, dosageFormId,
      ...(image && { image }),
      ...(reviewed && {
        indicationIds: reviewed.indicationIds && [...reviewed.indicationIds],
        drugClassId: reviewed.drugClassId,
        pregnancyStatus: reviewed.pregnancyStatus,
      }),
    };
  });

  const answerIds = new Map<string, string>();
  const occupied = new Set(catalogue.keys());
  for (const question of source.cases) {
    if (question.kind !== 'prescription') continue;
    for (const answerId of prescriptionAnswerIds(question)) {
      if (answerIds.has(answerId)) continue;
      const expected = reference.get(answerId)!;
      const prefix = 'practice-target-' + expected.id;
      let id = prefix;
      for (let suffix = 1; occupied.has(id); suffix++) id = prefix + '-' + suffix;
      occupied.add(id);
      answerIds.set(expected.id, id);
      // An RX answer reference is metadata. It never creates a selectable placement.
      medicines.push({ id, genericName: expected.genericName, strength: expected.strength, dosageFormId: expected.dosageFormId });
    }
  }

  const snapshot: PharmacySnapshot = { source: 'personal', layoutVersion, medicines, racks };
  return { snapshot, answerIds };
}

export function createPersonalSnapshot(game: Game, source: PersonalCaseSource, mappings: PersonalMedicineMappings) {
  return buildSnapshot(game, validatePersonalCaseSource(source), mappings);
}

export const personalPracticeCounts: PracticeCounts = { otc: 4, prescription: 2 };

function shuffled<T>(values: readonly T[], random: () => number) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const picked = Math.floor(random() * (index + 1));
    [result[index], result[picked]] = [result[picked], result[index]];
  }
  return result;
}

/** Randomly select each new run without favoring in-stock answers. */
export function planPersonalPractice(
  game: Game,
  source: PersonalCaseSource,
  config: PersonalPracticeConfig,
  mappings: PersonalMedicineMappings,
  random: () => number = Math.random,
): PersonalPracticePlan {
  validatePersonalCaseSource(source);
  validatePersonalPracticeConfig(config, source);
  const planned = config.eligibleCaseIds ? { ...personalPracticeCounts } : { ...config.targetCounts! };
  const eligibleCaseIds = config.eligibleCaseIds ?? config.approvedCaseIds!;
  const caseOrder = config.eligibleCaseIds ? shuffled(eligibleCaseIds, random) : eligibleCaseIds;
  return planSelectedCases(game, source, mappings, caseOrder, planned, config.version);
}

function planSelectedCases(
  game: Game,
  source: PersonalCaseSource,
  mappings: PersonalMedicineMappings,
  caseOrder: readonly string[],
  planned: PracticeCounts,
  practiceVersion: string,
): PersonalPracticePlan {
  const { snapshot, answerIds } = buildSnapshot(game, source, mappings);
  const inventory = availableInventory(snapshot);
  const questions = new Map(source.cases.map((question) => [question.id, question]));
  const cases: PlannedPersonalCase[] = [];
  const diagnostics: PersonalCaseDiagnostic[] = [];
  const actual = { otc: 0, prescription: 0 };
  for (const id of caseOrder) {
    const question = structuredClone(questions.get(id)!);
    const sourceAnswerMedicineId = question.kind === 'prescription' ? question.answerMedicineId : undefined;
    const prepared = question.kind === 'prescription'
      ? question.answerMedicineIds
        ? { ...question, answerMedicineIds: question.answerMedicineIds.map((id) => answerIds.get(id)!) }
        : { ...question, answerMedicineId: answerIds.get(question.answerMedicineId)! }
      : question;
    const feasibility = evaluateFeasibility(prepared, snapshot);
    const incomplete = incompleteScoringMedicineIds(prepared, inventory);
    if (feasibility.status === 'indeterminate') {
      diagnostics.push({ caseId: id, kind: prepared.kind, reason: 'feasibility_indeterminate', medicineIds: feasibility.medicineIds });
    } else if (incomplete.length) {
      diagnostics.push({ caseId: id, kind: prepared.kind, reason: 'unscorable_medicines', medicineIds: incomplete });
    } else if (actual[prepared.kind] < planned[prepared.kind]) {
      cases.push({ question: prepared, feasibility, sourceAnswerMedicineId });
      actual[prepared.kind]++;
    }
  }
  const shortfalls: PlanSummary['shortfalls'][number][] = [];
  for (const kind of ['otc', 'prescription'] as const) {
    const missing = planned[kind] - actual[kind];
    const incomplete = Math.min(missing, diagnostics.filter((entry) => entry.kind === kind).length);
    if (incomplete > 0) shortfalls.push({ kind, missing: incomplete, reason: 'insufficient_scoring_data' });
    if (missing > incomplete) shortfalls.push({
      kind, missing: missing - incomplete, reason: 'insufficient_eligible_cases',
    });
  }
  const summary: PlanSummary = {
    practiceVersion, sourceVersion: source.version, taxonomyVersion: source.taxonomy.taxonomyVersion,
    planned, actual, shortfalls, diagnostics,
  };
  const [first, ...rest] = cases;
  return first
    ? { ...summary, status: 'ready', snapshot, cases: [first, ...rest] }
    : { ...summary, status: 'cannot_start', reason: 'no_eligible_cases' };
}

/** Use a published assessment's cases and schedule with the student's current pharmacy snapshot. */
export function planPersonalAssessment(
  game: Game,
  publication: ValidatedTeacherPublication,
  selectedCaseIds: readonly string[],
  mappings: PersonalMedicineMappings,
): PersonalPracticePlan {
  if (!assessmentEntryAllowed(publication, 'personal-assessment')) throw new Error('此考卷僅供教師指定藥局使用。');
  const { edition } = publication;
  const source: PersonalCaseSource = {
    schemaVersion: edition.schemaVersion,
    version: edition.version,
    rulesVersion: edition.rulesVersion,
    taxonomy: edition.taxonomy,
    cases: edition.cases,
    medicines: edition.pharmacy.medicines,
  };
  validatePersonalCaseSource(source);
  const selected = resolveTeacherSessionCases(publication, selectedCaseIds);
  const planned = selected.reduce<PracticeCounts>((counts, question) => ({
    ...counts, [question.kind]: counts[question.kind] + 1,
  }), { otc: 0, prescription: 0 });
  return planSelectedCases(game, source, mappings, selected.map(({ id }) => id), planned, edition.version);
}
