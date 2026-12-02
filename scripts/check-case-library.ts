import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  emptyMedicines, libraryIndexPath, libraryRoot, medicinePath, mergeLibraryMedicines, revisionPath,
  validateLibraryIndex, validateLibraryRevision, type LibraryMedicines,
} from '../src/case-bank/library';
import { validateDictionary, validateDraftCases, type Dictionary, type Revision } from '../src/case-bank/model';

export const hashFile = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const parse = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const relative = libraryRoot.slice('public/simulation/'.length);

export function checkCaseLibrary(root: string, dictionaries: ReadonlyMap<string, Dictionary>, base?: string) {
  const indexFile = join(root, relative, 'index.json');
  const git = (args: string[]) => execFileSync('git', args);
  const oldAvailable = base && !/^0{40}$/.test(base) && git(['ls-tree', '-r', '--name-only', base, '--', libraryIndexPath]).length;
  if (!existsSync(indexFile)) {
    if (oldAvailable) throw new Error('公開案例題庫索引不可移除。');
    return;
  }
  const index = validateLibraryIndex(parse(indexFile));
  const previous = oldAvailable ? validateLibraryIndex(JSON.parse(git(['show', base + ':' + libraryIndexPath]).toString())) : undefined;
  const verify = (file: string, digest: string, historical: boolean) => {
    const bytes = readFileSync(join(root, relative, file));
    if (hashFile(bytes) !== digest || (historical && !bytes.equals(git(['show', base + ':' + libraryRoot + file]))))
      throw new Error('案例題庫檔案雜湊不符或歷史內容已變動：' + file);
    return JSON.parse(bytes.toString());
  };
  const preserve = (old: unknown[], next: unknown[]) =>
    old.every((row, i) => JSON.stringify(row) === JSON.stringify(next[i]));
  if (previous && !preserve(previous.medicineCatalogs, index.medicineCatalogs))
    throw new Error('已發布藥品資料版本不可覆寫。');
  let catalog = emptyMedicines;
  for (const [i, ref] of index.medicineCatalogs.entries()) {
    const found: LibraryMedicines = verify(medicinePath(ref.version), ref.sha256, i < (previous?.medicineCatalogs.length ?? 0));
    if (!Array.isArray(found?.medicines) || !found.brands || typeof found.brands !== 'object' || Array.isArray(found.brands))
      throw new Error('共用藥品檔案格式無效。');
    const merged = mergeLibraryMedicines(catalog, found);
    if (JSON.stringify(merged) !== JSON.stringify(found)) throw new Error('共用藥品不得刪除或重新排序既有項目。');
    catalog = found;
  }
  if (catalog.medicines.length) {
    const terms = (kind: 'indications' | 'drugClasses') =>
      [...new Map([...dictionaries.values()].flatMap((dict) => dict[kind].map((item) => [item.id, item] as const))).values()];
    validateDraftCases([], catalog.medicines, {
      schemaVersion: 1, version: 'library-medicine-check', indications: terms('indications'), drugClasses: terms('drugClasses'),
    });
  }
  for (const id of Object.keys(previous?.cases ?? {})) if (!Object.hasOwn(index.cases, id)) throw new Error('已發布案例不可刪除：' + id);
  for (const [id, entry] of Object.entries(index.cases)) {
    const old = previous && Object.hasOwn(previous.cases, id) ? previous.cases[id] : undefined;
    if (old && !preserve(old.history, entry.history)) throw new Error('已發布修訂不可刪除或覆寫：' + id);
    if (entry.current !== entry.history.at(-1)?.revisionId) throw new Error('目前案例須指向最後發布修訂：' + id);
    for (const [i, ref] of entry.history.entries()) {
      const historical = i < (old?.history.length ?? 0);
      const data: Revision = verify(revisionPath(id, ref.revisionId), ref.sha256, historical);
      if (data.caseId !== id || data.revisionId !== ref.revisionId || data.taxonomyVersion !== ref.taxonomyVersion || data.updatedAt !== ref.updatedAt)
        throw new Error('案例版本檔與索引不符：' + id);
      const dictionary = dictionaries.get(ref.taxonomyVersion);
      if (!dictionary) throw new Error('案例引用未登錄的分類版本：' + id);
      if (!historical) validateLibraryRevision(data, dictionary, catalog);
    }
  }
}
