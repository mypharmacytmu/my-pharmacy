import { c05Positions } from '../c05';
import { forms, positions, slots } from '../model';
import { normalizeCode, safeManifest, type CodeIndex } from '../teaching';
import { availableInventory, evaluateFeasibility, incompleteScoringMedicineIds } from './engine';
import { prescriptionAnswerIds, practiceModes, difficultyLevels } from './model';
import type { SimulationEdition } from './model';

export interface SimulationIndex {
  readonly schemaVersion: 2;
  readonly codes: Readonly<Record<string, { readonly active: boolean; readonly manifest: string }>>;
}

export class SimulationValidationError extends Error {
  readonly caseId?: string;
  readonly medicineIds?: readonly string[];

  constructor(
    readonly path: string,
    readonly code: string,
    readonly reason: string,
    details: { readonly caseId?: string; readonly medicineIds?: readonly string[] } = {},
  ) {
    super(`${path}: ${reason}`);
    this.caseId = details.caseId;
    this.medicineIds = details.medicineIds;
    this.name = 'SimulationValidationError';
  }
}

function fail(path: string, code: string, message: string): never {
  throw new SimulationValidationError(path, code, message);
}

function object(value: unknown, path: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail(path, 'type', 'Expected an object');
  return value as Record<string, unknown>;
}

function fields(record: Record<string, unknown>, allowed: readonly string[], path: string) {
  for (const key of Object.keys(record))
    if (!allowed.includes(key)) fail(`${path}.${key}`, 'unknown_field', 'Unsupported field');
}

function list(value: unknown, path: string, nonempty = false): unknown[] {
  if (!Array.isArray(value) || (nonempty && value.length === 0))
    fail(path, 'type', nonempty ? 'Expected a nonempty array' : 'Expected an array');
  return value;
}

function string(value: unknown, path: string) {
  if (typeof value !== 'string' || !value.trim()) fail(path, 'type', 'Expected nonempty text');
  return value;
}

function id(value: unknown, path: string) {
  const result = string(value, path);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(result)) fail(path, 'id', 'Invalid stable ID');
  return result;
}

function boolean(value: unknown, path: string) {
  if (typeof value !== 'boolean') fail(path, 'type', 'Expected a boolean');
}

function enumeration<T>(value: unknown, allowed: readonly T[], path: string): T {
  for (const option of allowed) if (option === value) return option;
  return fail(path, 'enum', `Expected one of ${allowed.join(', ')}`);
}

function unique<T>(items: Set<T>, value: T, path: string) {
  if (items.has(value)) fail(path, 'duplicate', 'Duplicate value');
  items.add(value);
}

function reference(value: unknown, known: ReadonlySet<string>, path: string) {
  const result = id(value, path);
  if (!known.has(result)) fail(path, 'reference', 'Unknown referenced ID');
  return result;
}

function references(value: unknown, known: ReadonlySet<string>, path: string, nonempty = false) {
  const seen = new Set<string>();
  for (const [i, item] of list(value, path, nonempty).entries()) {
    const itemPath = `${path}[${i}]`;
    unique(seen, reference(item, known, itemPath), itemPath);
  }
}

function taxonomyIds(value: unknown, path: string) {
  const ids = new Set<string>();
  for (const [i, item] of list(value, path).entries()) {
    const itemPath = `${path}[${i}]`;
    const entry = object(item, itemPath);
    fields(entry, ['id', 'label'], itemPath);
    unique(ids, id(entry.id, itemPath + '.id'), itemPath + '.id');
    string(entry.label, itemPath + '.label');
  }
  return ids;
}

export function validateSimulationIndex(value: unknown, legacyIndex: CodeIndex): SimulationIndex {
  const index = object(value, '$');
  fields(index, ['schemaVersion', 'codes'], '$');
  enumeration(index.schemaVersion, [2], '$.schemaVersion');
  const paths = new Set<string>();
  for (const [code, item] of Object.entries(object(index.codes, '$.codes'))) {
    const path = `$.codes.${code}`;
    let canonical: string;
    try {
      canonical = normalizeCode(code);
    } catch {
      fail(path, 'code', 'Invalid simulation code');
    }
    if (canonical !== code) fail(path, 'code', 'Expected uppercase code');
    if (Object.hasOwn(legacyIndex.codes, code)) fail(path, 'code_conflict', 'Code already exists in v1');
    const entry = object(item, path);
    fields(entry, ['active', 'manifest'], path);
    boolean(entry.active, path + '.active');
    if (!safeManifest(entry.manifest)) fail(path + '.manifest', 'path', 'Unsafe manifest path');
    unique(paths, entry.manifest, path + '.manifest');
  }
  return value as SimulationIndex;
}

const caseFields = ['id', 'kind', 'title', 'prompt', 'explanation', 'targetSeconds', 'allowPersonalPractice', 'teaching'];

export function validateSimulationEdition(value: unknown, manifest?: string): SimulationEdition {
  const edition = object(value, '$');
  fields(edition, ['schemaVersion', 'version', 'rulesVersion', 'taxonomy', 'pharmacy', 'cases'], '$');
  enumeration(edition.schemaVersion, [2], '$.schemaVersion');
  const rules = enumeration(edition.rulesVersion, ['phase2a-1', 'phase2a-2'], '$.rulesVersion');
  const version = id(edition.version, '$.version');
  const expectedManifest = `versions/${version}.json`;
  if (!safeManifest(expectedManifest) || (manifest !== undefined && manifest !== expectedManifest))
    fail('$.version', 'path', 'Version and manifest path must match');

  const taxonomy = object(edition.taxonomy, '$.taxonomy');
  fields(taxonomy, ['taxonomyVersion', 'indications', 'drugClasses'], '$.taxonomy');
  id(taxonomy.taxonomyVersion, '$.taxonomy.taxonomyVersion');
  const indications = taxonomyIds(taxonomy.indications, '$.taxonomy.indications');
  const classes = taxonomyIds(taxonomy.drugClasses, '$.taxonomy.drugClasses');

  const pharmacy = object(edition.pharmacy, '$.pharmacy');
  fields(pharmacy, ['source', 'layoutVersion', 'medicines', 'racks'], '$.pharmacy');
  enumeration(pharmacy.source, ['personal', 'teacher'], '$.pharmacy.source');
  const layout = enumeration(pharmacy.layoutVersion, ['legacy', 'c05'], '$.pharmacy.layoutVersion');
  const medicines = new Set<string>();
  for (const [i, item] of list(pharmacy.medicines, '$.pharmacy.medicines').entries()) {
    const path = `$.pharmacy.medicines[${i}]`;
    const medicine = object(item, path);
    fields(medicine, ['id', 'genericName', 'strength', 'dosageFormId', 'indicationIds', 'drugClassId', 'pregnancyStatus', 'image'], path);
    unique(medicines, id(medicine.id, path + '.id'), path + '.id');
    string(medicine.genericName, path + '.genericName');
    string(medicine.strength, path + '.strength');
    enumeration(medicine.dosageFormId, forms.map(([form]) => form), path + '.dosageFormId');
    if (medicine.image !== undefined) {
      string(medicine.image, path + '.image');
      if (/^(?:https?:\/\/)?(?:drive\.google\.com|www\.googleapis\.com\/drive|lh3\.googleusercontent\.com\/drive)/i.test(String(medicine.image)))
        fail(path + '.image', 'private_image', 'Private Google Drive URLs cannot be included in student content');
    }
    if (medicine.indicationIds !== undefined) references(medicine.indicationIds, indications, path + '.indicationIds');
    if (medicine.drugClassId !== undefined) reference(medicine.drugClassId, classes, path + '.drugClassId');
    if (medicine.pregnancyStatus !== undefined)
      enumeration(medicine.pregnancyStatus, ['allowed', 'contraindicated', 'review', 'unknown'], path + '.pregnancyStatus');
  }

  const rackIds = new Set<string>((layout === 'legacy' ? positions : c05Positions).map(({ id }) => id));
  const racks = new Set<string>();
  for (const [i, item] of list(pharmacy.racks, '$.pharmacy.racks').entries()) {
    const path = `$.pharmacy.racks[${i}]`;
    const rack = object(item, path);
    fields(rack, ['rackId', 'placements'], path);
    unique(racks, reference(rack.rackId, rackIds, path + '.rackId'), path + '.rackId');
    const occupied = new Set<number>();
    for (const [j, item] of list(rack.placements, path + '.placements').entries()) {
      const placementPath = `${path}.placements[${j}]`;
      const placement = object(item, placementPath);
      fields(placement, ['slotIndex', 'medicineId', 'selectable'], placementPath);
      const slot = placement.slotIndex;
      if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= slots.length)
        fail(placementPath + '.slotIndex', 'slot', 'Slot does not exist in the declared layout');
      unique(occupied, slot, placementPath + '.slotIndex');
      reference(placement.medicineId, medicines, placementPath + '.medicineId');
      boolean(placement.selectable, placementPath + '.selectable');
    }
  }

  const cases = new Set<string>();
  for (const [i, item] of list(edition.cases, '$.cases', true).entries()) {
    const path = `$.cases[${i}]`;
    const question = object(item, path);
    const kind = enumeration(question.kind, ['otc', 'prescription'], path + '.kind');
    const specific = kind === 'otc'
      ? ['requiredIndicationIds', 'allergyDrugClassIds', 'pregnancy', 'maxDistinctMedicines', 'reviewedAnswerMedicineIds']
      : [rules === 'phase2a-2' ? 'answerMedicineIds' : 'answerMedicineId'];
    if (kind === 'prescription' && Object.hasOwn(question, 'answerMedicineId') && Object.hasOwn(question, 'answerMedicineIds'))
      fail(path + '.answerMedicineIds', 'ambiguous_answer', 'Specify only one RX answer field');
    fields(question, [...caseFields, ...specific], path);
    unique(cases, id(question.id, path + '.id'), path + '.id');
    for (const key of ['title', 'prompt', 'explanation']) string(question[key], path + '.' + key);
    const target = question.targetSeconds;
    if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0)
      fail(path + '.targetSeconds', 'time', 'Expected finite target seconds greater than zero');
    boolean(question.allowPersonalPractice, path + '.allowPersonalPractice');
    if (question.teaching !== undefined) {
      const meta = object(question.teaching, path + '.teaching');
      fields(meta, ['modes', 'diseaseTopic', 'difficulty', 'teachingCodes'], path + '.teaching');
      const modes = list(meta.modes, path + '.teaching.modes');
      const modeSet = new Set<string>();
      for (const mode of modes) unique(modeSet, enumeration(mode, practiceModes, path + '.teaching.modes'), path + '.teaching.modes');
      if (modeSet.has('random-practice') !== question.allowPersonalPractice)
        fail(path + '.teaching.modes', 'mode', 'Random practice flag and mode must agree');
      if (typeof meta.diseaseTopic !== 'string' || meta.diseaseTopic.length > 100 || meta.diseaseTopic.trim() !== meta.diseaseTopic)
        fail(path + '.teaching.diseaseTopic', 'format', 'Expected a topic of at most 100 characters');
      enumeration(meta.difficulty, ['', ...difficultyLevels], path + '.teaching.difficulty');
      const codes = new Set<string>();
      for (const code of list(meta.teachingCodes, path + '.teaching.teachingCodes')) {
        if (typeof code !== 'string' || !/^[A-Z0-9]{6}$/.test(code)) fail(path + '.teaching.teachingCodes', 'format', 'Expected six-character teaching code');
        unique(codes, code, path + '.teaching.teachingCodes');
      }
    }
    if (kind === 'prescription') {
      if (rules === 'phase2a-2') {
        const answerPath = path + '.answerMedicineIds';
        const seen = new Set<string>();
        for (const [index, item] of list(question.answerMedicineIds, answerPath, true).entries()) {
          const itemPath = `${answerPath}[${index}]`;
          const answer = id(item, itemPath);
          if (!medicines.has(answer))
            throw new SimulationValidationError(itemPath, 'reference', 'Unknown RX medicine ID: ' + answer, {
              caseId: question.id as string, medicineIds: [answer],
            });
          unique(seen, answer, itemPath);
        }
      } else reference(question.answerMedicineId, medicines, path + '.answerMedicineId');
    }
    else {
      const reviewed = question.reviewedAnswerMedicineIds !== undefined;
      references(question.requiredIndicationIds, indications, path + '.requiredIndicationIds', !reviewed);
      if (reviewed) {
        references(question.reviewedAnswerMedicineIds, medicines, path + '.reviewedAnswerMedicineIds', true);
        const modes = (question.teaching as { modes?: unknown[] } | undefined)?.modes;
        if ((question.requiredIndicationIds as unknown[]).length || question.maxDistinctMedicines !== 1 ||
          !Array.isArray(modes) || modes.some((mode) => mode !== 'random-practice'))
          fail(path + '.reviewedAnswerMedicineIds', 'mode', 'Reviewed single-product cases support personal random practice only');
      }
      references(question.allergyDrugClassIds, classes, path + '.allergyDrugClassIds');
      enumeration(question.pregnancy, ['yes', 'no', 'unknown'], path + '.pregnancy');
      const limit = question.maxDistinctMedicines;
      if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1)
        fail(path + '.maxDistinctMedicines', 'limit', 'Expected a positive integer limit');
    }
  }
  return value as SimulationEdition;
}

/** Data-level gate for a teacher edition. Presentation and scheduling belong to work package C. */
export function validateTeacherEdition(value: unknown, manifest?: string): SimulationEdition {
  const edition = validateSimulationEdition(value, manifest);
  if (edition.cases.some((question) => question.kind === 'otc' && question.reviewedAnswerMedicineIds))
    fail('$.cases', 'mode', 'Reviewed-product cases must be compiled into the personal practice pool, not an assessment');
  if (edition.pharmacy.source !== 'teacher')
    fail('$.pharmacy.source', 'mode', 'Teacher publication requires a teacher snapshot');
  const stock = availableInventory(edition.pharmacy);
  for (const [i, question] of edition.cases.entries()) {
    const result = evaluateFeasibility(question, edition.pharmacy);
    const path = `$.cases[${i}]`;
    if (result.status === 'indeterminate')
      throw new SimulationValidationError(path, result.status, 'Required teaching or safety data is incomplete', {
        caseId: question.id, medicineIds: result.medicineIds,
      });
    if (result.status === 'unsolvable') {
      const reason = question.kind === 'prescription'
        ? 'No selectable stocked medicine matches the three approved prescription fields'
        : 'No eligible selectable stock covers all requirements within the item limit';
      throw new SimulationValidationError(path, result.status, reason, {
        caseId: question.id,
        ...(question.kind === 'prescription' && { medicineIds: result.missingMedicineIds ?? prescriptionAnswerIds(question) }),
      });
    }
    const incomplete = incompleteScoringMedicineIds(question, stock);
    if (incomplete.length)
      throw new SimulationValidationError(path, 'insufficient_data', 'Selectable medicines cannot be scored objectively', {
        caseId: question.id, medicineIds: incomplete,
      });
  }
  return edition;
}
