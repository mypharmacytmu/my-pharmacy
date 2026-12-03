import type { Bank } from '../case-bank/model';
import type { Medicine } from '../model';

export interface LegacyTeachingDraft { catalog: Medicine[]; themes: { id: string; title: string; code: string; ids: string[] }[] }
export interface MigrationConflict { kind: 'case' | 'medicine' | 'assessment' | 'topic'; id: string; reason: string }

export function inspectLegacyMigration(current: { bank: Bank; teaching: LegacyTeachingDraft }, incoming: { bank?: Bank; teaching?: LegacyTeachingDraft }) {
  const conflicts: MigrationConflict[] = [];
  const duplicate = <T>(kind: MigrationConflict['kind'], before: T[], after: T[], key: (item: T) => string) => {
    const known = new Map(before.map((item) => [key(item), item]));
    let added = 0; let duplicates = 0;
    for (const item of after) {
      const id = key(item); const old = known.get(id);
      if (!old) added++;
      else if (JSON.stringify(old) === JSON.stringify(item)) duplicates++;
      else conflicts.push({ kind, id, reason: '同一 ID 的內容不同，必須由教師選擇保留版本。' });
    }
    return { added, duplicates };
  };
  const bank = incoming.bank;
  const teaching = incoming.teaching;
  return {
    cases: duplicate('case', current.bank.revisions, bank?.revisions ?? [], (item) => `${item.caseId}/${item.revisionId}`),
    medicines: duplicate('medicine', current.bank.medicines, bank?.medicines ?? [], (item) => item.id),
    assessments: duplicate('assessment', current.bank.assessments, bank?.assessments ?? [], (item) => `${item.code}/${item.version}`),
    topics: duplicate('topic', current.teaching.themes, teaching?.themes ?? [], (item) => item.id),
    teachingMedicines: duplicate('medicine', current.teaching.catalog, teaching?.catalog ?? [], (item) => item.id),
    conflicts,
    canCommit: conflicts.length === 0,
  };
}

export function mergeLegacyMigration(current: { bank: Bank; teaching: LegacyTeachingDraft }, incoming: { bank?: Bank; teaching?: LegacyTeachingDraft }) {
  const preview = inspectLegacyMigration(current, incoming);
  if (!preview.canCommit) throw new Error('搬移含內容衝突，不能自動覆寫。');
  const merge = <T>(before: T[], after: T[], key: (item: T) => string) => [...new Map([...before, ...after].map((item) => [key(item), item])).values()];
  const bank = incoming.bank;
  const teaching = incoming.teaching;
  return {
    bank: bank ? { ...current.bank,
      revisions: merge(current.bank.revisions, bank.revisions, (item) => `${item.caseId}/${item.revisionId}`),
      medicines: merge(current.bank.medicines, bank.medicines, (item) => item.id),
      brands: { ...current.bank.brands, ...bank.brands },
      assessments: merge(current.bank.assessments, bank.assessments, (item) => `${item.code}/${item.version}`),
      updatedAt: new Date(Math.max(Date.now(), Date.parse(current.bank.updatedAt || '1970-01-01') + 1)).toISOString(),
    } : current.bank,
    teaching: teaching ? {
      catalog: merge(current.teaching.catalog, teaching.catalog, (item) => item.id),
      themes: merge(current.teaching.themes, teaching.themes, (item) => item.id),
    } : current.teaching,
  };
}

export function readLegacyIndexedDb(database: 'my-pharmacy-case-bank-v1' | 'my-pharmacy-admin-v1', store: 'drafts', key: 'bank' | 'current') {
  return new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open(database);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(store)) { db.close(); resolve(undefined); return; }
      const read = db.transaction(store).objectStore(store).get(key);
      read.onsuccess = () => { db.close(); resolve(read.result); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
    request.onerror = () => reject(request.error);
  });
}
