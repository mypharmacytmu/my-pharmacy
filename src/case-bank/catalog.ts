import { validateTeacherPublication } from '../simulation/teacher-publication';
import { validateSimulationIndex } from '../simulation/validation';
import { loadIndex } from '../teaching';
import type { PatientDialogue } from '../operation/dialogue';
import { revisionKey, validateDictionary, type Revision } from './model';
import { publicSheetsRepository } from '../google/published';

const base = import.meta.env.BASE_URL;

export function publishedDialogueForCase(
  rows: readonly Record<string, unknown>[], version: string, caseId: string,
): PatientDialogue | undefined {
  const row = rows.find((item) => String(item.version_id ?? '') === version && String(item.case_id ?? '') === caseId);
  if (!row) return undefined;
  const name = String(row.patient_name ?? '');
  const speech = String(row.speech ?? '');
  return name.trim() && speech.trim() ? { name, speech } : undefined;
}

export async function readPublic(path: string, optional = false): Promise<unknown> {
  const response = await fetch(base + path, { cache: 'no-store' });
  const fallback = response.headers.get('content-type')?.includes('text/html');
  if (optional && (response.status === 404 || (response.ok && fallback))) return undefined;
  if (!response.ok || fallback) throw new Error('無法讀取公開資料：' + path);
  return response.json();
}

export async function loadBankCatalog() {
  const sheets = await publicSheetsRepository();
  const [teaching, rawIndex, rawDictionaryIndex, cloudDictionaries] = await Promise.all([
    loadIndex(), sheets ? sheets.simulationIndex() : readPublic('simulation/index.json'), readPublic('simulation/taxonomies/index.json'),
    sheets?.publishedDictionaries(),
  ]);
  const index = validateSimulationIndex(rawIndex, teaching);
  const dictionaryIndex = rawDictionaryIndex as { schemaVersion?: number; current?: string; versions?: string[] };
  if (dictionaryIndex.schemaVersion !== 1 || !dictionaryIndex.current ||
      !Array.isArray(dictionaryIndex.versions) || !dictionaryIndex.versions.includes(dictionaryIndex.current) ||
      new Set(dictionaryIndex.versions).size !== dictionaryIndex.versions.length ||
      dictionaryIndex.versions.some((item) => typeof item !== 'string' || !/^[a-z0-9-]{1,80}$/.test(item))) {
    throw new Error('公開分類索引版本不正確。');
  }
  const dictionaries = new Map(await Promise.all(dictionaryIndex.versions.map(async (version) => {
    const dictionary = validateDictionary(await readPublic('simulation/taxonomies/' + version + '.json'));
    if (dictionary.version !== version) throw new Error('分類字典與索引版本不符。');
    return [version, dictionary] as const;
  })));
  for (const [version, dictionary] of cloudDictionaries ?? []) dictionaries.set(version, dictionary);
  const cloudDictionary = [...(cloudDictionaries?.values() ?? [])].at(-1);
  return { teaching, index, dictionary: cloudDictionary ?? dictionaries.get(dictionaryIndex.current)!, dictionaries };
}

export async function loadPublishedHistory(catalog: Awaited<ReturnType<typeof loadBankCatalog>>) {
  const published = new Map<string, Revision>();
  const usage = new Map<string, string[]>();
  const sheets = await publicSheetsRepository();
  const tables = sheets ? await sheets.readAll() : undefined;
  const entries = await Promise.all(Object.entries(catalog.index.codes).map(async ([code, entry]) => {
    const version = entry.manifest.slice('versions/'.length, -'.json'.length);
    if (sheets && tables) {
      const publication = await sheets.assessment(version);
      const caseRows = (tables.get('assessment_cases') ?? []).filter((row) => row.version_id === version);
      const dialogueRows = tables.get('assessment_dialogues') ?? [];
      const indexRow = [...(tables.get('publication_index') ?? [])].reverse().find((row) => row.content_type === 'assessment' && row.code === code);
      const revisions: Revision[] = publication.edition.cases.map((question) => ({
        caseId: question.id, question,
        dialogue: publishedDialogueForCase(dialogueRows, version, question.id),
        revisionId: String(caseRows.find((row) => row.case_id === question.id)?.revision_id || 'published-' + version),
        review: '已核准', stage: 'published', status: 'active', taxonomyVersion: publication.edition.taxonomy.taxonomyVersion,
        createdAt: String(indexRow?.published_at || '1970-01-01T00:00:00.000Z'), updatedAt: String(indexRow?.published_at || '1970-01-01T00:00:00.000Z'),
      }));
      return { code, revisions };
    }
    const data = await readPublic(`simulation/case-bank/${version}.json`, true) as
      { schemaVersion?: number; code?: string; version?: string; revisions?: Revision[] } | undefined;
    if (data) {
      if (data.schemaVersion !== 1 || data.code !== code || data.version !== version || !Array.isArray(data.revisions))
        throw new Error('公開案例修訂資料格式不正確：' + version);
      return { code, revisions: data.revisions };
    }
    // Older versions lack revision metadata. Create a display-only key from the immutable edition ID.
    const { edition } = validateTeacherPublication(await readPublic('simulation/' + entry.manifest), entry.manifest);
    const revisions: Revision[] = edition.cases.map((question) => ({
      caseId: question.id, question, revisionId: 'published-' + version, review: 'DEMO',
      stage: 'published', status: 'active', taxonomyVersion: edition.taxonomy.taxonomyVersion,
      createdAt: '', updatedAt: '',
    }));
    return { code, revisions };
  }));
  for (const { code, revisions } of entries) {
    for (const revision of revisions) {
      const key = revisionKey(revision);
      published.set(key, { ...revision, stage: 'published' });
      usage.set(key, [...(usage.get(key) ?? []), code]);
    }
  }
  return { published: [...published.values()], usage };
}

import { emptyMedicines, libraryRoot, medicinePath, revisionPath, validateLibraryIndex, type LibraryMedicines, type LibraryRef } from './library';
import { fileHash } from './publication';

const publicLibrary = libraryRoot.slice('public/'.length);
async function checkedLibraryFile<T>(path: string, sha256: string): Promise<T> {
  const response = await fetch(base + publicLibrary + path, { cache: 'no-store' });
  if (!response.ok) throw new Error('無法讀取公開題庫檔案：' + path);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (await fileHash(bytes) !== sha256) throw new Error('公開題庫檔案校驗不符：' + path);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function readLibraryRevision(id: string, ref: LibraryRef) {
  return checkedLibraryFile<Revision>(revisionPath(id, ref.revisionId), ref.sha256);
}

export async function loadLibrary() {
  const raw = await readPublic(publicLibrary + 'index.json');
  const index = validateLibraryIndex(raw);
  const picked = index.medicineCatalogs.at(-1);
  const medicineRequest = picked ? checkedLibraryFile<LibraryMedicines>(medicinePath(picked.version), picked.sha256) : Promise.resolve(emptyMedicines);
  const entries = Object.entries(index.cases);
  const published: Revision[] = [];
  for (let first = 0; first < entries.length; first += 16) {
    published.push(...await Promise.all(entries.slice(first, first + 16).map(async ([id, row]) => {
      const ref = row.history.find(({ revisionId }) => revisionId === row.current)!;
      const item = await readLibraryRevision(id, ref);
      if (item.caseId !== id || item.revisionId !== ref.revisionId || item.taxonomyVersion !== ref.taxonomyVersion || item.updatedAt !== ref.updatedAt)
        throw new Error('目前案例版本與索引不符：' + id);
      return { ...item, status: row.active ? 'active' as const : 'inactive' as const, stage: 'published' as const };
    })));
  }
  return { index, published, ...await medicineRequest };
}
