import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blankBank } from '../src/case-bank/model';
import { bundledCatalogPlan, bundledMedicineDraft } from '../src/case-bank/bundled-catalog';
import { forms } from '../src/model';

describe('bundled 2026 shared catalogue', () => {
  it('includes the seven packs once, with valid medicine fields and distinct stable IDs', () => {
    const plan = bundledCatalogPlan(blankBank);
    expect(plan).toHaveLength(76);
    expect(new Set(plan.map(row => row.id)).size).toBe(76);
    expect(Object.fromEntries([...new Set(plan.map(row => row.product.code))]
      .map(code => [code, plan.filter(row => row.product.code === code).length])))
      .toEqual({ AR2026: 12, GI2026: 14, WA2026: 12, AN2026: 7, CC2026: 14, DE2026: 6, MY2026: 11 });
    for (const { product, status } of plan) {
      expect(status).toBe('missing');
      expect(product.genericName && product.brand && product.strength).toBeTruthy();
      expect(forms.some(([id]) => id === product.dosageFormId)).toBe(true);
      const manifest = JSON.parse(readFileSync(new URL('../public/teaching/' + product.manifest, import.meta.url), 'utf8'));
      const original = manifest.medicines[Number(product.id.split(':')[1]) - 1];
      expect([product.brand, product.genericName, product.strength, product.dosageFormId, product.classification])
        .toEqual([original.brand, original.genericName, original.strength, original.dosageFormId, original.classification ?? '未分類']);
    }
  });

  it('preserves an existing exact product, distinguishes equivalent brands, and detects an occupied ID', () => {
    const plan = bundledCatalogPlan(blankBank);
    const first = plan.find(row => row.id === 'AN2026-2')!;
    const second = plan.find(row => row.id === 'AN2026-3')!;
    const { brand, ...medicine } = bundledMedicineDraft(first.product, 'CLS_BASIC', 'unknown');
    const bank = { ...blankBank, medicines: [medicine], brands: { [medicine.id]: brand } };
    const updated = bundledCatalogPlan(bank);
    expect(updated.find(row => row.id === first.id)?.status).toBe('existing');
    expect(updated.find(row => row.id === second.id)?.status).toBe('missing');
    expect(bundledCatalogPlan({ ...bank, brands: { [medicine.id]: 'different brand' } })
      .find(row => row.id === first.id)?.status).toBe('conflict');
    expect(bundledCatalogPlan({ ...blankBank, medicines: [{ ...medicine, id: 'TEACHER-ID' }], brands: { 'TEACHER-ID': brand } })
      .find(row => row.id === first.id)?.existingId).toBe('TEACHER-ID');
    expect(medicine.indicationIds).toEqual([]);
    expect(medicine.pregnancyStatus).toBe('unknown');
  });
});
