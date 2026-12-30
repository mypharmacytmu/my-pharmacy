import { expect, test } from 'vitest';
import { blankBank, validateBackup, type Bank, type Dictionary } from '../src/case-bank/model';
import { missingMedicineReferences, repairMedicineReferences, validateBankForReferenceRepair } from '../src/case-bank/reference-repair';

const dictionary: Dictionary = { schemaVersion: 1, version: 'tax-1', indications: [{ id: 'PAIN', label: '疼痛', status: 'active' }],
  drugClasses: [{ id: 'BASIC', label: '基本', status: 'active' }] };
const registry = new Map([[dictionary.version, dictionary]]);
const bank: Bank = { ...blankBank, updatedAt: '2026-12-30T00:00:00.000Z', medicines: [
  { id: 'MED1', genericName: 'Med', strength: '1mg', dosageFormId: 'tablet', indicationIds: ['PAIN', 'TYPO'], drugClassId: 'BAD_CLASS', pregnancyStatus: 'unknown' },
], brands: { MED1: 'Brand' } };

test('genuine orphan references open only the recovery path without mutating original records', () => {
  expect(() => validateBackup(bank, dictionary, [], registry)).toThrow();
  const read = validateBankForReferenceRepair(bank, dictionary, [], registry);
  expect(read.medicines).toEqual(bank.medicines);
  expect(missingMedicineReferences(read, registry).map(({ id }) => id)).toEqual(['TYPO', 'BAD_CLASS']);
  const issues = missingMedicineReferences(read, registry);
  expect(() => repairMedicineReferences(read, registry, dictionary, {})).toThrow('有效替代分類');
  expect(() => repairMedicineReferences(read, registry, dictionary, { [issues[0].key]: 'BASIC', [issues[1].key]: 'BASIC' })).toThrow('有效替代分類');
  const repaired = repairMedicineReferences(read, registry, dictionary, { [issues[0].key]: 'PAIN', [issues[1].key]: 'BASIC' });
  expect(repaired.medicines[0]).toEqual({ ...bank.medicines[0], indicationIds: ['PAIN'], drugClassId: 'BASIC' });
  expect(repaired.brands).toEqual(bank.brands);
  expect(validateBackup(repaired, dictionary, [], registry).medicines).toEqual(repaired.medicines);
  expect(bank.medicines[0].indicationIds).toEqual(['PAIN', 'TYPO']);
});

test('adding verified terms allows original records to become valid without replacement', () => {
  const next = { ...dictionary, version: 'tax-2', indications: [...dictionary.indications, { id: 'TYPO', label: '新適應症', status: 'active' as const }],
    drugClasses: [...dictionary.drugClasses, { id: 'BAD_CLASS', label: '新分類', status: 'active' as const }] };
  const extended = new Map([...registry, [next.version, next]]);
  expect(missingMedicineReferences(bank, extended)).toEqual([]);
  expect(validateBackup(bank, next, [], extended).medicines).toEqual(bank.medicines);
});

test('recovery does not swallow unrelated data errors', () => {
  const broken = { ...bank, medicines: [{ ...bank.medicines[0], genericName: '' }] };
  expect(() => validateBankForReferenceRepair(broken, dictionary, [], registry)).toThrow();
});
