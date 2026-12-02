import { validateTeacherPublication } from '../simulation/teacher-publication';
import { validateSimulationIndex } from '../simulation/validation';
import { loadIndex } from '../teaching';
import { revisionKey, validateDictionary, type Revision } from './model';

const base = import.meta.env.BASE_URL;
export async function readPublic(path: string, optional = false): Promise<unknown> {
  const response = await fetch(base + path, { cache: 'no-store' });
  const fallback = response.headers.get('content-type')?.includes('text/html');
  if (optional && (response.status === 404 || (response.ok && fallback))) return undefined;
  if (!response.ok || fallback) throw new Error('無法讀取公開資料：' + path);
  return response.json();
}

export async function loadBankCatalog() {
  const [teaching, rawIndex, rawDictionaryIndex] = await Promise.all([
    loadIndex(), readPublic('simulation/index.json'), readPublic('simulation/taxonomies/index.json'),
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
  return { teaching, index, dictionary: dictionaries.get(dictionaryIndex.current)!, dictionaries };
}

export async function loadPublishedHistory(catalog: Awaited<ReturnType<typeof loadBankCatalog>>) {
  const published = new Map<string, Revision>();
  const usage = new Map<string, string[]>();
  const entries = await Promise.all(Object.entries(catalog.index.codes).map(async ([code, entry]) => {
    const version = entry.manifest.slice('versions/'.length, -'.json'.length);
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
