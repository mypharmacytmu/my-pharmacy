import { describe, expect, test } from 'vitest';
import { medicineDraft, upsertCatalogMedicine } from '../src/case-bank/medicine-admin';
import { blankBank, type Dictionary } from '../src/case-bank/model';

const dictionary: Dictionary = { schemaVersion: 1, version: 'taxonomy-v1',
  indications: [{ id: 'HEADACHE', label: '頭痛', status: 'active' }],
  drugClasses: [{ id: 'ANALGESIC', label: '止痛藥', status: 'active' }] };
const input = { id: 'N02BE01', genericName: 'Paracetamol', brand: 'Test Brand', strength: '500 mg',
  dosageFormId: 'tablet', drugClassId: 'ANALGESIC', indicationIds: ['HEADACHE'], pregnancyStatus: 'allowed' as const };

describe('shared medicine catalog editor', () => {
  test('adds one stable medicine ID and rejects a duplicate instead of overwriting it', () => {
    const added = upsertCatalogMedicine(blankBank, dictionary, input);
    expect(added.medicines).toEqual([expect.objectContaining({ id: 'N02BE01', indicationIds: ['HEADACHE'] })]);
    expect(added.brands.N02BE01).toBe('Test Brand');
    expect(() => upsertCatalogMedicine(added, dictionary, { ...input, genericName: 'Different' }))
      .toThrow('藥品 ID 已存在');
  });

  test('updates only through the explicit existing ID and retains references', () => {
    const added = upsertCatalogMedicine(blankBank, dictionary, input);
    const updated = upsertCatalogMedicine(added, dictionary, { ...input, strength: '650 mg', brand: '' }, 'N02BE01');
    expect(updated.medicines).toHaveLength(1);
    expect(updated.medicines[0].strength).toBe('650 mg');
    expect(updated.brands.N02BE01).toBeUndefined();
    expect(medicineDraft(updated, updated.medicines[0])).toMatchObject({ id: 'N02BE01', strength: '650 mg' });
    expect(() => upsertCatalogMedicine(added, dictionary, { ...input, id: 'NEW_ID' }, 'N02BE01'))
      .toThrow('不可重新指派');
  });

  test('blocks invalid taxonomy references and incomplete fields', () => {
    expect(() => upsertCatalogMedicine(blankBank, dictionary, { ...input, drugClassId: 'UNKNOWN' }))
      .toThrow('找不到有效藥理分類');
    expect(() => upsertCatalogMedicine(blankBank, dictionary, { ...input, indicationIds: ['UNKNOWN'] }))
      .toThrow('找不到有效適應症');
    expect(() => upsertCatalogMedicine(blankBank, dictionary, { ...input, genericName: '' }))
      .toThrow('英文學名與劑量為必填');
  });
});
