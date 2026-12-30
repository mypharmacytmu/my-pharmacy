import { validateBackup, type Bank, type Dictionary, type DictionaryKind, type Revision } from './model';

export interface MedicineReferenceIssue {
  key: string;
  medicineId: string;
  kind: DictionaryKind;
  id: string;
}
const keyFor = (medicineId: string, kind: DictionaryKind, id: string) => JSON.stringify([medicineId, kind, id]);

export function missingMedicineReferences(bank: Bank, dictionaries: ReadonlyMap<string, Dictionary>): MedicineReferenceIssue[] {
  const versions = [...dictionaries.values(), ...(bank.dictionaryDraft ? [bank.dictionaryDraft.dictionary] : [])];
  const known = (kind: DictionaryKind) => new Set(versions.flatMap((dictionary) => dictionary[kind].map(({ id }) => id)));
  const indications = known('indications'), classes = known('drugClasses');
  const issues: MedicineReferenceIssue[] = [];
  for (const medicine of bank.medicines) {
    for (const id of new Set(medicine.indicationIds ?? [])) if (!indications.has(id))
      issues.push({ key: keyFor(medicine.id, 'indications', id), medicineId: medicine.id, kind: 'indications', id });
    if (medicine.drugClassId && !classes.has(medicine.drugClassId))
      issues.push({ key: keyFor(medicine.id, 'drugClasses', medicine.drugClassId), medicineId: medicine.id, kind: 'drugClasses', id: medicine.drugClassId });
  }
  return issues;
}

/** Only for entering a restricted recovery UI. Never save the temporary validation copy. */
export function validateBankForReferenceRepair(bank: Bank, dictionary: Dictionary, published: readonly Revision[],
  dictionaries: ReadonlyMap<string, Dictionary>): Bank {
  const issues = missingMedicineReferences(bank, dictionaries);
  if (!issues.length) return validateBackup(bank, dictionary, published, dictionaries);
  const missing = new Set(issues.map(({ key }) => key));
  const temporary = { ...bank, medicines: bank.medicines.map((medicine) => {
    const next = { ...medicine };
    if (next.indicationIds) Object.assign(next, { indicationIds: next.indicationIds.filter((id) => !missing.has(keyFor(next.id, 'indications', id))) });
    if (next.drugClassId && missing.has(keyFor(next.id, 'drugClasses', next.drugClassId))) delete (next as { drugClassId?: string }).drugClassId;
    return next;
  }) };
  const verified = validateBackup(temporary, dictionary, published, dictionaries);
  return { ...verified, medicines: bank.medicines }; // preserve ALL original references until explicit repair
}

/** No automatic inference, no deletion. Only the explicitly confirmed missing references are replaced. */
export function repairMedicineReferences(bank: Bank, dictionaries: ReadonlyMap<string, Dictionary>,
  target: Dictionary, replacements: Readonly<Record<string, string>>): Bank {
  const issues = missingMedicineReferences(bank, dictionaries);
  const allowed = new Map(issues.map((issue) => [issue.key, issue]));
  if (Object.keys(replacements).some((key) => !allowed.has(key))) throw new Error('待修正資料已變更，請重新載入。');
  for (const issue of issues) {
    if (!target[issue.kind].some((term) => term.status === 'active' && term.id === replacements[issue.key]))
      throw new Error(`請選擇 ${issue.medicineId} 的有效替代分類：${issue.id}`);
  }
  return { ...bank, medicines: bank.medicines.map((medicine) => {
    const replace = (kind: DictionaryKind, id: string) => replacements[keyFor(medicine.id, kind, id)] ?? id;
    return { ...medicine,
      ...(medicine.indicationIds && { indicationIds: [...new Set(medicine.indicationIds.map((id) => replace('indications', id)))] }),
      ...(medicine.drugClassId && { drugClassId: replace('drugClasses', medicine.drugClassId) }),
    };
  }) };
}
