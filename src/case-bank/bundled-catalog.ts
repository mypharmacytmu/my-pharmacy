import { productIdentity } from '../model';
import type { Bank } from './model';
import { reviewCases, type ReviewProduct } from './otc-review';

/** The reviewed teaching data uses the same stable code:ordinal identifiers as the bundled manifests.
 * Reuse an identical branded product, but never replace an existing teacher record or merge brands. */
export function bundledCatalogPlan(bank: Bank) {
  const products = [...new Map(reviewCases.flatMap(({ products }) => products.map((product) => [product.id, product] as const))).values()];
  return products.map((product) => {
    const id = product.id.replace(':', '-');
    const existing = bank.medicines.find((medicine) => medicine.id.toLowerCase() === id.toLowerCase());
    // Review classification is a display label (including 未分類), not part of branded identity.
    const productKey = productIdentity({ genericName: product.genericName, strength: product.strength,
      dosageFormId: product.dosageFormId, brand: product.brand });
    const matches = (medicine: Bank['medicines'][number]) =>
      productIdentity({ ...medicine, brand: bank.brands[medicine.id] ?? '' }) === productKey;
    if (existing) return { product, id, status: matches(existing) ? 'existing' as const : 'conflict' as const, existingId: existing.id };
    const same = bank.medicines.filter(matches);
    if (same.length === 1) return { product, id, status: 'existing' as const, existingId: same[0].id };
    if (same.length > 1) return { product, id, status: 'conflict' as const, existingId: same.map(({ id }) => id).join('、') };
    return { product, id, status: 'missing' as const, existingId: '' };
  });
}

export function bundledMedicineDraft(product: ReviewProduct, drugClassId: string, pregnancyStatus: 'allowed' | 'contraindicated' | 'review' | 'unknown') {
  return { id: product.id.replace(':', '-'), genericName: product.genericName, brand: product.brand, strength: product.strength,
    dosageFormId: product.dosageFormId, drugClassId, indicationIds: [], pregnancyStatus };
}
