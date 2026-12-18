import { productIdentity, upsert, type Medicine } from './model';
import { normalizeCode, type TeachingPack } from './teaching';
import type { CloudTeachingDraft, CloudTeachingTheme } from './google/private-teaching';

export const bundled2026Codes = ['AR2026', 'GI2026', 'WA2026', 'AN2026', 'CC2026', 'DE2026', 'MY2026'] as const;

/** Build an additive private draft; never overwrite existing teachers' products or themes. */
export function mergeBundledTeachingDraft(draft: CloudTeachingDraft, pack: TeachingPack, rawCode: string) {
  const code = normalizeCode(rawCode);
  if (!bundled2026Codes.some(item => item === code)) throw new Error('非 2026 教材代碼。');
  if (draft.themes.some(theme => theme.code.trim().toUpperCase() === code))
    throw new Error('已有此代碼的主題草稿，請開啟既有草稿。');
  let catalog: Medicine[] = [...draft.catalog];
  const ids: string[] = [];
  let added = 0, reused = 0;
  for (const medicine of pack.medicines) {
    const found = catalog.find(item => productIdentity(item) === productIdentity(medicine));
    if (found) {
      ids.push(found.id);
      reused++;
    } else {
      catalog = upsert(catalog, medicine);
      ids.push(catalog[catalog.length - 1].id);
      added++;
    }
  }
  const theme: CloudTeachingTheme = { id: crypto.randomUUID(), title: pack.title, code, ids: [...new Set(ids)] };
  return { draft: { catalog, themes: [...draft.themes, theme] }, theme, added, reused };
}
