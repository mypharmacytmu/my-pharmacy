import type { PatientDialogue } from '../operation/dialogue';
import { validateDialogue } from '../operation/dialogue';
import type { MedicineReference, PharmacySnapshot, SimulationCase, TeachingTaxonomy } from '../simulation/model';
import { validateSimulationEdition } from '../simulation/validation';
import { normalizeCode, safeManifest } from '../teaching';
import { c05Positions } from '../c05';
import { slots } from '../model';

export type Term = { id: string; label: string; status: 'active' | 'deprecated' };
export interface Dictionary {
  schemaVersion: 1;
  version: string;
  indications: Term[];
  drugClasses: Term[];
}
export interface DictionaryDraft {
  baseVersion: string;
  dictionary: Dictionary;
  approvedAt?: string;
}
export interface Revision {
  caseId: string;
  revisionId: string;
  question: SimulationCase;
  dialogue?: PatientDialogue;
  taxonomyVersion: string;
  status: 'active' | 'inactive';
  stage: 'draft' | 'published';
  createdAt: string;
  updatedAt: string;
}
export interface Assessment {
  name: string;
  code: string;
  version: string;
  selected: string[];
  selectedCaseIds?: string[];
  verifiedSignature?: string;
  exportedSignature?: string;
  racks: PharmacySnapshot['racks'];
  active: boolean;
  schedule?: { kind: 'fixed' } | { kind: 'pool'; counts: { otc: number; prescription: number } };
}
export interface SlotDesign {
  code: string;
  racks: PharmacySnapshot['racks'];
  updatedAt: string;
  publishedVersion?: string;
}
export interface Bank {
  schemaVersion: 1;
  updatedAt: string;
  revisions: Revision[];
  medicines: MedicineReference[];
  brands: Record<string, string>;
  assessments: Assessment[];
  slotDesigns?: SlotDesign[];
  inactiveKeys?: string[];
  caseBankPhase?: 2;
  caseStatus?: Record<string, 'active' | 'inactive'>;
  exportedCases?: string[];
  exportedCaseStates?: Record<string, string>;
  dictionaryDraft?: DictionaryDraft;
}
export const blankBank: Bank = { schemaVersion: 1, updatedAt: '', revisions: [], medicines: [], brands: {}, assessments: [] };
export const revisionKey = (revision: Revision) => revision.caseId + '/' + revision.revisionId;
export const stableId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const safeId = (value: unknown): value is string => typeof value === 'string' && stableId.test(value);
const isoDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function validateDictionary(value: unknown): Dictionary {
  const data = value as Dictionary;
  if (data?.schemaVersion !== 1 || !safeId(data.version)) throw new Error('分類字典版本不正確。');
  for (const terms of [data.indications, data.drugClasses]) {
    if (!Array.isArray(terms)) throw new Error('分類字典缺少分類清單。');
    const ids = new Set<string>();
    const labels = new Set<string>();
    for (const term of terms) {
      if (!safeId(term?.id) || typeof term.label !== 'string' || !term.label.trim() ||
          term.label !== term.label.trim() || !['active', 'deprecated'].includes(term.status)) {
        throw new Error('分類代碼、名稱或狀態格式不正確。');
      }
      const id = term.id.toLowerCase();
      const label = term.label.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
      if (ids.has(id) || labels.has(label)) throw new Error('分類代碼或名稱重複：' + term.id);
      ids.add(id);
      labels.add(label);
    }
  }
  return data;
}

export const dictionaryKinds = ['indications', 'drugClasses'] as const;
export type DictionaryKind = typeof dictionaryKinds[number];

export function validateDictionaryTransition(base: Dictionary, next: Dictionary) {
  validateDictionary(next);
  if (!/^[a-z0-9-]{1,80}$/.test(next.version) || next.version === base.version)
    throw new Error('請建立不同且有效的新字典版本。');
  for (const kind of dictionaryKinds) {
    const ids = new Set(next[kind].map(({ id }) => id));
    for (const { id } of base[kind]) if (!ids.has(id))
      throw new Error('已發布的分類 ID 必須保留：' + id);
  }
}

export function dictionaryChanges(base: Dictionary, next: Dictionary) {
  const changes = { existing: 0, added: 0, renamed: 0, deprecated: 0, activated: 0, removed: 0, impacted: [] as { kind: DictionaryKind; id: string }[] };
  for (const kind of dictionaryKinds) {
    const previous = new Map(base[kind].map((term) => [term.id, term]));
    changes.existing += previous.size;
    for (const term of next[kind]) {
      const old = previous.get(term.id);
      if (!old) changes.added++;
      else {
        previous.delete(term.id);
        if (old.label !== term.label) changes.renamed++;
        if (old.status !== term.status) {
          if (term.status === 'deprecated') changes.deprecated++;
          else changes.activated++;
        }
        if (old.label !== term.label || old.status !== term.status) changes.impacted.push({ kind, id: term.id });
      }
    }
    changes.removed += previous.size;
    for (const id of previous.keys()) changes.impacted.push({ kind, id });
  }
  return changes;
}

export function dictionaryReferences(bank: Bank, kind: DictionaryKind, id: string) {
  const cases = bank.revisions.filter(({ question }) => question.kind === 'otc' &&
    (kind === 'indications' ? question.requiredIndicationIds : question.allergyDrugClassIds).includes(id))
    .map((revision) => revision.caseId + '／' + revision.revisionId);
  const medicines = bank.medicines.filter((medicine) => kind === 'indications'
    ? medicine.indicationIds?.includes(id) : medicine.drugClassId === id).map((medicine) => medicine.id);
  return { cases, medicines };
}

export function usableDictionaryDraft(bank: Bank, official: Dictionary) {
  const draft = bank.dictionaryDraft;
  return draft?.baseVersion === official.version ? draft : undefined;
}

export function taxonomy(dictionary: Dictionary): TeachingTaxonomy {
  const snapshot = (terms: Term[]) => terms.map(({ id, label }) => ({ id, label }));
  return {
    taxonomyVersion: dictionary.version,
    indications: snapshot(dictionary.indications),
    drugClasses: snapshot(dictionary.drugClasses),
  };
}

export function validateDraftCases(revisions: readonly Revision[], medicines: readonly MedicineReference[], dictionary: Dictionary) {
  const ids = new Set<string>();
  for (const row of revisions) {
    if (!safeId(row?.caseId) || !safeId(row.revisionId) || row.question?.id !== row.caseId ||
        row.taxonomyVersion !== dictionary.version || !['draft', 'published'].includes(row.stage) ||
        !['active', 'inactive'].includes(row.status) ||
        !isoDate(row.createdAt) || !isoDate(row.updatedAt) || ids.has(revisionKey(row))) {
      throw new Error('案例修訂格式、分類版本或識別碼不正確。');
    }
    ids.add(revisionKey(row));
    if (row.dialogue) validateDialogue({
      schemaVersion: 1, personalSourceVersion: '', teacherVersion: '', cases: { [row.caseId]: row.dialogue },
    });
  }
  // Historical revisions of the same case are valid, so validate one revision per case at a time.
  if (revisions.length) {
    for (const revision of revisions) validateSimulationEdition({
      schemaVersion: 2, rulesVersion: 'phase2a-2', version: 'case-bank-validation',
      taxonomy: taxonomy(dictionary), cases: [revision.question],
      pharmacy: { source: 'teacher', layoutVersion: 'c05', medicines, racks: [] },
    });
  } else if (medicines.length) {
    validateSimulationEdition({
      schemaVersion: 2, rulesVersion: 'phase2a-2', version: 'case-bank-validation',
      taxonomy: taxonomy(dictionary),
      cases: [{
        id: 'validation-only', kind: 'prescription', title: 'validation', prompt: 'validation',
        explanation: 'validation', targetSeconds: 1, allowPersonalPractice: false,
        answerMedicineIds: [medicines[0].id],
      }],
      pharmacy: { source: 'teacher', layoutVersion: 'c05', medicines, racks: [] },
    });
  }
}

export function validateBackup(value: unknown, dictionary: Dictionary, publicRevisions: readonly Revision[] = [],
  dictionaries: ReadonlyMap<string, Dictionary> = new Map([[dictionary.version, dictionary]])): Bank {
  let bank = value as Bank;
  if (bank?.schemaVersion !== 1 || !isoDate(bank.updatedAt) || !Array.isArray(bank.revisions) ||
      !Array.isArray(bank.medicines) || !bank.brands || typeof bank.brands !== 'object' || Array.isArray(bank.brands) ||
      !Array.isArray(bank.assessments)) throw new Error('備份格式或版本不支援。');
  // Old backups can contain the removed case review marker. Drop it without
  // translating DEMO or pending data into an approval state.
  bank = { ...bank, revisions: bank.revisions.map((revision) => {
    const { review: _legacyReview, ...current } = revision as Revision & { review?: unknown };
    return current;
  }) };
  let releasedDraft = false;
  if (bank.dictionaryDraft !== undefined) {
    const draft = bank.dictionaryDraft;
    const base = dictionaries.get(draft?.baseVersion);
    if (!base || (draft.approvedAt !== undefined && !isoDate(draft.approvedAt)))
      throw new Error('備份字典草稿缺少可驗證的原始版本或核准時間。');
    validateDictionaryTransition(base, draft.dictionary);
    const published = dictionaries.get(draft.dictionary.version);
    if (published && JSON.stringify(published) !== JSON.stringify(draft.dictionary))
      throw new Error('備份字典版本與網站的已發布內容衝突。');
    releasedDraft = Boolean(published);
    dictionaries = new Map([...dictionaries, [draft.dictionary.version, draft.dictionary]]);
  }
  const known = [...dictionaries.values()];
  const terms = (kind: 'indications' | 'drugClasses') => [...new Map(known.flatMap(
    (version) => version[kind].map((term) => [term.id, term] as const),
  )).values()];
  validateDraftCases([], bank.medicines, { ...dictionary, indications: terms('indications'), drugClasses: terms('drugClasses') });
  const groups = new Map<string, Revision[]>();
  for (const row of bank.revisions) {
    const version = row?.taxonomyVersion;
    if (!dictionaries.has(version)) throw new Error('題庫草稿使用未登錄的分類版本。');
    groups.set(version, [...(groups.get(version) ?? []), row]);
  }
  for (const [key, revisions] of groups) {
    const version = dictionaries.get(key)!;
    const classIds = new Set(version.drugClasses.map(({ id }) => id));
    const indicationIds = new Set(version.indications.map(({ id }) => id));
    const medicines = bank.medicines.filter((item) => (!item.drugClassId || classIds.has(item.drugClassId)) &&
      (!item.indicationIds || item.indicationIds.every((id) => indicationIds.has(id))));
    validateDraftCases(revisions, medicines, version);
  }
  const medicineIds = new Set(bank.medicines.map(({ id }) => id));
  if (bank.slotDesigns !== undefined && !Array.isArray(bank.slotDesigns)) throw new Error('備份組卷格位格式不正確。');
  const slotCodes = new Set<string>();
  for (const design of bank.slotDesigns ?? []) {
    let code = '';
    try { code = normalizeCode(design?.code); } catch { throw new Error('備份組卷格位包含無效組卷編號。'); }
    if (slotCodes.has(code) || !isoDate(design.updatedAt) || !Array.isArray(design.racks))
      throw new Error('備份組卷格位版本或組卷編號重複。');
    slotCodes.add(code);
    const usedSlots = new Set<string>();
    for (const rack of design.racks) {
      if (!c05Positions.some(({ id }) => id === rack?.rackId) || !Array.isArray(rack.placements))
        throw new Error(`備份組卷 ${code} 含無效藥架。`);
      for (const placement of rack.placements) {
        const key = `${rack.rackId}/${placement?.slotIndex}`;
        if (!medicineIds.has(placement?.medicineId) || !Number.isInteger(placement.slotIndex) ||
            placement.slotIndex < 0 || placement.slotIndex >= slots.length || typeof placement.selectable !== 'boolean' || usedSlots.has(key))
          throw new Error(`備份組卷 ${code} 含無效或重複格位。`);
        usedSlots.add(key);
      }
    }
  }
  for (const [id, brand] of Object.entries(bank.brands)) {
    if (!medicineIds.has(id) || typeof brand !== 'string' || !brand.trim()) throw new Error('備份商品名資料不正確。');
  }
  const keys = new Set(bank.revisions.map(revisionKey));
  if (keys.size !== bank.revisions.length) throw new Error('備份內含重複的案例修訂。');
  for (const revision of publicRevisions) keys.add(revisionKey(revision));
  if (bank.inactiveKeys !== undefined && (!Array.isArray(bank.inactiveKeys) ||
      !bank.inactiveKeys.every((key) => keys.has(key)))) throw new Error('備份停用修訂不存在。');
  for (const item of bank.assessments) {
    if (!Array.isArray(item?.selected) || !item.selected.every((key) => typeof key === 'string') ||
        (item.selectedCaseIds !== undefined && (!Array.isArray(item.selectedCaseIds) || !item.selectedCaseIds.every((id) => typeof id === 'string'))) ||
        typeof item.name !== 'string' || typeof item.code !== 'string' || typeof item.version !== 'string' ||
        typeof item.active !== 'boolean' || !Array.isArray(item.racks) ||
        (item.schedule !== undefined && (item.schedule.kind === 'pool'
          ? !Number.isSafeInteger(item.schedule.counts?.otc) || item.schedule.counts.otc < 0 ||
            !Number.isSafeInteger(item.schedule.counts?.prescription) || item.schedule.counts.prescription < 0
          : item.schedule.kind !== 'fixed')) ||
        item.racks.some((rack: PharmacySnapshot['racks'][number]) => typeof rack?.rackId !== 'string' ||
          !Array.isArray(rack.placements) || rack.placements.some((placement: PharmacySnapshot['racks'][number]['placements'][number]) =>
            !medicineIds.has(placement?.medicineId) || !Number.isInteger(placement.slotIndex) ||
            typeof placement.selectable !== 'boolean'))) throw new Error('備份評量格式或參照不正確。');
  }
  if (bank.caseStatus !== undefined && (!bank.caseStatus || Array.isArray(bank.caseStatus) ||
      Object.entries(bank.caseStatus).some(([id, value]) => !safeId(id) || !['active', 'inactive'].includes(value))))
    throw new Error('案例啟用狀態格式不正確。');
  return releasedDraft ? { ...bank, dictionaryDraft: undefined } : bank;
}

export function assessmentIds(assessment: Assessment) {
  const code = normalizeCode(assessment.code.trim());
  const version = assessment.version.trim();
  const manifest = 'versions/' + version + '.json';
  if (!safeManifest(manifest)) throw new Error('教師版本限小寫英數與連字號，最長 80 字。');
  return { code, version, manifest };
}
