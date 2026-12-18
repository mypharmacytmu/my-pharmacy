import { expect, test } from 'vitest';
import { mergeBundledTeachingDraft } from '../src/bundled-teaching-draft';
import type { TeachingPack } from '../src/teaching';

const pack: TeachingPack = { schemaVersion: 1, version: 'demo', title: '示範教材', medicines: [
  { genericName: 'Acetaminophen', strength: '500 mg', dosageFormId: 'tablet', brand: 'A' },
  { genericName: 'Acetaminophen', strength: '500 mg', dosageFormId: 'tablet', brand: 'B' },
] };
test('imports distinct brands without overwriting existing teacher products or themes', () => {
  const existing = { ...pack.medicines[0], id: 'preserved', indication: 'existing teacher data' };
  const before = { catalog: [existing], themes: [{ id: 'other', title: 'Other', code: 'XX1234', ids: ['preserved'] }] };
  const result = mergeBundledTeachingDraft(before, pack, 'ar2026');
  expect(result.added).toBe(1);
  expect(result.reused).toBe(1);
  expect(result.draft.catalog[0]).toEqual(existing);
  expect(result.draft.catalog[1].brand).toBe('B');
  expect(result.theme.ids).toEqual(['preserved', result.draft.catalog[1].id]);
  expect(result.draft.themes[0]).toEqual(before.themes[0]);
  expect(before.catalog).toHaveLength(1);
  expect(() => mergeBundledTeachingDraft(result.draft, pack, 'AR2026')).toThrow('已有此代碼');
});
