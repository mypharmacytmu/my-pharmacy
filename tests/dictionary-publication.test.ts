import { expect, test, vi } from 'vitest';
import { prepareDictionaryAddition, publishDictionaryAddition, type DictionaryPublicationAccess,
  publishSingleDictionaryItem } from '../src/google/dictionary-publication';
import type { Dictionary } from '../src/case-bank/model';
import { setGoogleSession } from '../src/google/session';
import { publicSheetSchema } from '../src/google/schema';

const base: Dictionary = { schemaVersion: 1, version: 'taxonomy-v1',
  indications: [{ id: 'HEADACHE', label: '頭痛', status: 'active' }],
  drugClasses: [{ id: 'NSAID', label: '非類固醇消炎藥', status: 'active' }] };

function memoryAccess(options: { failWrite?: boolean; failReadback?: boolean } = {}) {
  let current: Dictionary | undefined;
  const versions = new Map<string, Dictionary>();
  const audit = vi.fn<DictionaryPublicationAccess['audit']>();
  const access: DictionaryPublicationAccess = {
    readCurrent: vi.fn(async () => current),
    readVersion: vi.fn(async (version) => options.failReadback ? undefined : versions.get(version)),
    writeVersion: vi.fn(async (prepared) => {
      if (options.failWrite) throw new Error('write failed');
      versions.set(prepared.dictionary.version, structuredClone(prepared.dictionary));
    }),
    activate: vi.fn(async (prepared) => { current = structuredClone(prepared.dictionary); }),
    audit,
  };
  return { access, versions, audit, current: () => current };
}

test.each([
  ['indications', 'NAUSEA', '噁心'],
  ['drugClasses', 'ANTIHISTAMINE', '抗組織胺'],
] as const)('single %s item publishes a complete immutable successor', async (kind, id, label) => {
  const memory = memoryAccess();
  const result = await publishDictionaryAddition(memory.access, base, { kind, id, label }, 'teacher@example.edu',
    () => '2026-12-08T00:00:00.000Z');
  expect(result.dictionary[kind]).toContainEqual({ id, label, status: 'active' });
  expect(result.dictionary.indications).toContainEqual(base.indications[0]);
  expect(result.dictionary.drugClasses).toContainEqual(base.drugClasses[0]);
  expect(memory.current()?.version).toBe(result.dictionary.version);
  expect(memory.audit).toHaveBeenLastCalledWith(expect.objectContaining({ result: 'published', actor: 'teacher@example.edu' }));
});

test.each([
  [{ kind: 'indications', id: 'HEADACHE', label: '另一名稱' }, '分類 ID 已存在'],
  [{ kind: 'indications', id: 'bad id', label: '名稱' }, '分類 ID 必須'],
  [{ kind: 'drugClasses', id: 'NEW_CLASS', label: '  ' }, '顯示名稱不得空白'],
] as const)('invalid or duplicate additions are rejected before writes', async (input, error) => {
  const memory = memoryAccess();
  await expect(publishDictionaryAddition(memory.access, base, input, 'teacher@example.edu')).rejects.toThrow(error);
  expect(memory.access.writeVersion).not.toHaveBeenCalled();
  expect(memory.access.activate).not.toHaveBeenCalled();
});

test.each([{ failWrite: true }, { failReadback: true }])('write/readback failure leaves current version unchanged', async (options) => {
  const memory = memoryAccess(options);
  await expect(publishDictionaryAddition(memory.access, base,
    { kind: 'indications', id: 'NAUSEA', label: '噁心' }, 'teacher@example.edu')).rejects.toThrow();
  expect(memory.current()).toBeUndefined();
  expect(memory.access.activate).not.toHaveBeenCalled();
  expect(memory.audit).toHaveBeenLastCalledWith(expect.objectContaining({ result: 'failed' }));
});

test('retry after an uncertain successful response does not create another version', async () => {
  const memory = memoryAccess();
  const input = { kind: 'indications' as const, id: 'NAUSEA', label: '噁心' };
  const first = await publishDictionaryAddition(memory.access, base, input, 'teacher@example.edu');
  const writes = vi.mocked(memory.access.writeVersion).mock.calls.length;
  const second = await publishDictionaryAddition(memory.access, base, input, 'teacher@example.edu');
  expect(second).toMatchObject({ repeated: true, dictionary: { version: first.dictionary.version } });
  expect(memory.access.writeVersion).toHaveBeenCalledTimes(writes);
  expect(memory.access.activate).toHaveBeenCalledTimes(1);
});

test('prepared content is deterministic and rejects duplicate display names', async () => {
  const input = { kind: 'indications' as const, id: 'NAUSEA', label: '噁心' };
  expect((await prepareDictionaryAddition(base, input)).dictionary.version)
    .toBe((await prepareDictionaryAddition(base, input)).dictionary.version);
  await expect(prepareDictionaryAddition(base, { ...input, id: 'OTHER', label: '頭痛' })).rejects.toThrow('重複');
});

test('direct publishing requires an authorized Google teacher session and the public schema has immutable taxonomy tables', async () => {
  setGoogleSession(undefined);
  await expect(publishSingleDictionaryItem(base, { kind: 'indications', id: 'NAUSEA', label: '噁心' }))
    .rejects.toThrow('有權限的教師 Google 帳號');
  expect(publicSheetSchema.find(({ title }) => title === 'taxonomy_versions')?.key).toEqual(['version_id']);
  expect(publicSheetSchema.find(({ title }) => title === 'taxonomy_terms')?.key).toEqual(['version_id', 'kind', 'term_id']);
});
