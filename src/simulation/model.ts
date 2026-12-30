export type SimulationMode = 'personal' | 'teacher';
export type PregnancyStatus = 'allowed' | 'contraindicated' | 'review' | 'unknown';

export interface PrescriptionIdentity {
  readonly genericName: string;
  readonly strength: string;
  readonly dosageFormId: string;
}

export interface MedicineReference extends PrescriptionIdentity {
  readonly id: string;
  /** Public immutable publication URL. Private draft URLs must never be placed here. */
  readonly image?: string;
  /** Omission means unreviewed. An empty list explicitly covers no indications. */
  readonly indicationIds?: readonly string[];
  readonly drugClassId?: string;
  readonly pregnancyStatus?: PregnancyStatus;
}

export interface TeachingTaxonomy {
  readonly taxonomyVersion: string;
  readonly indications: readonly { readonly id: string; readonly label: string }[];
  readonly drugClasses: readonly { readonly id: string; readonly label: string }[];
}

export interface PharmacySnapshot {
  readonly source: SimulationMode;
  readonly layoutVersion: 'legacy' | 'c05';
  readonly medicines: readonly MedicineReference[];
  readonly racks: readonly {
    readonly rackId: string;
    readonly placements: readonly {
      readonly slotIndex: number;
      readonly medicineId: string;
      readonly selectable: boolean;
    }[];
  }[];
}

export type AvailableInventory = ReadonlyMap<string, MedicineReference>;

export const practiceModes = ['random-practice', 'personal-assessment', 'teacher-assessment'] as const;
export type PracticeMode = typeof practiceModes[number];
export type AssessmentMode = Exclude<PracticeMode, 'random-practice'>;
export const practiceModeLabels: Record<PracticeMode, string> = {
  'random-practice': '個人隨機練習',
  'personal-assessment': '個人藥局考卷',
  'teacher-assessment': '教師指定藥局',
};
export const difficultyLevels = ['基礎', '中階', '進階'] as const;
export const diseaseTopics = ['過敏性鼻炎', '感冒', '疼痛', '胃腸道疾病', '皮膚炎', '肌肉疼痛', '傷口與痤瘡'] as const;
export interface CaseTeachingMetadata {
  readonly modes: readonly PracticeMode[];
  readonly diseaseTopic: string;
  readonly difficulty: '' | typeof difficultyLevels[number];
  readonly teachingCodes: readonly string[];
}
/** Old data retains both exam entries and its original random-practice flag. */
export function caseTeaching(question: SimulationCase): CaseTeachingMetadata {
  return question.teaching ?? { modes: [...(question.allowPersonalPractice ? ['random-practice' as const] : []),
    'personal-assessment', 'teacher-assessment'], diseaseTopic: '', difficulty: '', teachingCodes: [] };
}
export const allowsPractice = (question: SimulationCase, mode: PracticeMode) => caseTeaching(question).modes.includes(mode);

interface CaseBase {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly explanation: string;
  readonly targetSeconds: number;
  readonly allowPersonalPractice: boolean;
  readonly teaching?: CaseTeachingMetadata;
}

export interface OtcCase extends CaseBase {
  readonly kind: 'otc';
  readonly requiredIndicationIds: readonly string[];
  /** Teacher-confirmed single-product alternatives for personal practice; compiled to a practice-only answer label at publication. */
  readonly reviewedAnswerMedicineIds?: readonly string[];
  readonly allergyDrugClassIds: readonly string[];
  readonly pregnancy: 'yes' | 'no' | 'unknown';
  readonly maxDistinctMedicines: number;
}

export type PrescriptionCase = CaseBase & { readonly kind: 'prescription' } & (
  | { readonly answerMedicineId: string; readonly answerMedicineIds?: never }
  | { readonly answerMedicineIds: readonly string[]; readonly answerMedicineId?: never }
);

export function prescriptionAnswerIds(question: PrescriptionCase): readonly string[] {
  return question.answerMedicineIds ?? [question.answerMedicineId];
}

export type SimulationCase = OtcCase | PrescriptionCase;

export interface SimulationEdition {
  readonly schemaVersion: 2;
  readonly version: string;
  readonly rulesVersion: 'phase2a-1' | 'phase2a-2';
  readonly taxonomy: TeachingTaxonomy;
  readonly pharmacy: PharmacySnapshot;
  readonly cases: readonly SimulationCase[];
}

export type StudentAnswer =
  | { readonly kind: 'medicines'; readonly medicineIds: readonly string[] }
  | { readonly kind: 'unavailable' };

export type FeasibilityResult =
  | { readonly status: 'solvable'; readonly minimumMedicines: number }
  | { readonly status: 'unsolvable'; readonly missingMedicineIds?: readonly string[] }
  | { readonly status: 'indeterminate'; readonly medicineIds: readonly string[] };

export type SafetyReason =
  | 'allergy_match'
  | 'missing_drug_class'
  | 'pregnancy_contraindicated'
  | 'pregnancy_data_insufficient';

export type SafetyResult =
  | { readonly status: 'eligible' }
  | { readonly status: 'ineligible' | 'indeterminate'; readonly reasons: readonly SafetyReason[] };

export interface ScoredQuestion {
  readonly status: 'scored';
  readonly accuracy: number;
  readonly speedScore: number;
  readonly score: number;
  readonly elapsedSeconds: number;
  readonly detail:
    | {
        readonly kind: 'otc';
        readonly covered: readonly string[];
        readonly missing: readonly string[];
        readonly ineligible: readonly { readonly medicineId: string; readonly reasons: readonly SafetyReason[] }[];
        readonly baseAccuracy: number;
        readonly minimumMedicines: number;
        /** Count only, so tied optimal sets never incriminate an arbitrary medicine. */
        readonly redundantMedicines: number;
      }
    | { readonly kind: 'prescription'; readonly mismatches: readonly (keyof PrescriptionIdentity)[] }
    | {
        readonly kind: 'prescription_set';
        readonly matchedMedicineIds: readonly string[];
        readonly missingMedicineIds: readonly string[];
        readonly extraMedicineIds: readonly string[];
      }
    | { readonly kind: 'unavailable'; readonly feasibility: 'solvable' | 'unsolvable' };
}

export type ScoringResult =
  | ScoredQuestion
  | {
      readonly status: 'blocked';
      readonly reason: 'empty_answer' | 'item_limit' | 'invalid_time' | 'not_available'
        | 'unavailable_not_allowed' | 'insufficient_data';
      readonly medicineIds?: readonly string[];
    };

/** Milliseconds on a clock that advances during suspend. Start only once the task is usable. */
export interface QuestionTiming {
  readonly readyAtMs: number;
  readonly submittedAtMs: number;
}
