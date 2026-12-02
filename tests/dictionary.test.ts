import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/node';
import { expect, test } from 'vitest';
import { backupOverlap, createBackup, inspectBackup } from '../src/case-bank/backup';
import { blankBank, dictionaryReferences, validateDictionary, validateDictionaryTransition } from '../src/case-bank/model';
import { dictionaryWorkbook, inspectDictionaryWorkbook } from '../src/case-bank/dictionary-workbook';
import { packageAssessment, packageDictionary } from '../src/case-bank/publication';
import { inspectWorkbook } from '../src/case-bank/workbook';
import { validateSimulationIndex } from '../src/simulation/validation';
import { validateIndex } from '../src/teaching';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const official = validateDictionary(read('public/simulation/taxonomies/case-bank-taxonomy-v1.json'));
const newer = { ...official, version: 'taxonomy-fixture-v2',
  indications: [...official.indications, { id: 'NEW_TEST', label: '測試適應症', status: 'active' as const }] };
const registry = new Map([[official.version, official]]);
const draft = { baseVersion: official.version, dictionary: newer, approvedAt: '2026-12-02T00:00:00Z' };
const teaching = validateIndex(read('public/teaching/index.json'));
const current = { teaching, index: validateSimulationIndex(read('public/simulation/index.json'), teaching),
  dictionary: official, dictionaries: registry };

async function excel(bytes: Uint8Array) {
  const temp = mkdtempSync(join(tmpdir(), 'pharmacy-dictionary-'));
  try {
    const path = join(temp, 'dictionary.xlsx');
    writeFileSync(path, bytes);
    return await readWorkbook(path);
  } finally { rmSync(temp, { recursive: true }); }
}

test('published, draft and blank Excel export with version provenance and round-trip', async () => {
  const source = await excel(dictionaryWorkbook(official, official.version, '已發布'));
  const published = inspectDictionaryWorkbook(source, official, official, registry);
  expect(published.issues).toEqual([]);
  expect(published.next).toEqual(official);
  const edited = await excel(dictionaryWorkbook(newer, official.version, '未發布草稿'));
  const result = inspectDictionaryWorkbook(edited, official, official, registry);
  expect(result.issues).toEqual([]);
  expect(result.changes.added).toBe(1);
  const blank = await excel(dictionaryWorkbook(official, official.version, '空白模板', true));
  expect(blank[0].data).toHaveLength(1);
  expect(inspectDictionaryWorkbook(blank, official, official, registry).next).toEqual(official);
});

test('dictionary import rejects malformed, duplicate and stale workbook entries', async () => {
  const rows = await excel(dictionaryWorkbook(official, official.version, '已發布'));
  rows[0].data.push(['HEAD_ACHE', '測試', 'active'], ['BAD ID', '格式', 'active'],
    ['NO_NAME', null, 'active'], ['BAD_STATUS', '錯誤狀態', 'no'], ['SAME_NAME', '頭痛', 'active']);
  const result = inspectDictionaryWorkbook(rows, official, official, registry);
  for (const token of ['重複 ID', '不合法', '空白', '只允許', '重複名稱'])
    expect(result.issues.join(' ')).toContain(token);
  const stale = inspectDictionaryWorkbook(rows, newer, newer, new Map([...registry, [newer.version, newer]]));
  expect(stale.issues.join(' ')).toContain('過時字典');
  expect(stale.sinceSource?.added).toBe(1);
  expect(() => validateDictionaryTransition(official, { ...newer, indications: [] })).toThrow('分類 ID 必須保留');
});

test('v2 backup carries draft and keeps v1 compatibility while rejecting missing references', () => {
  const backup = createBackup({ ...blankBank, dictionaryDraft: draft }, official);
  const restored = inspectBackup(JSON.parse(JSON.stringify(backup)), official, [], registry);
  expect(restored.bank.dictionaryDraft).toEqual(draft);
  expect(backupOverlap(restored.bank, restored.bank).dictionary).toBe(newer.version);
  expect(inspectBackup({ ...blankBank, updatedAt: backup.createdAt }, official, [], registry).bank.revisions).toEqual([]);
  expect(() => inspectBackup({ ...backup, baseDictionaryVersion: 'missing' }, official, [], registry)).toThrow('尚未登錄');
  expect(() => inspectBackup({ ...backup, schemaVersion: 99 }, official, [], registry)).toThrow('版本不支援');
});

test('combined package includes approved dictionary dependency and blocks deprecated references', async () => {
  const sheet = await readWorkbook('docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx');
  const loaded = inspectWorkbook(sheet, 'full', newer, blankBank).next!;
  const assessed = loaded.assessments[0];
  const bank = { ...loaded, revisions: loaded.revisions.map((row) => ({ ...row, review: '已核准' as const })) };
  const impacted = dictionaryReferences(bank, 'indications', 'HEAD_ACHE');
  expect(impacted.cases.some((id) => id.startsWith('OTC_DEMO_01'))).toBe(true);
  expect(impacted.medicines).toContain('COMB_01');
  await expect(packageAssessment(bank, assessed, newer, current)).rejects.toThrow('未核准');
  const archive = unzipSync(await packageAssessment({ ...bank, dictionaryDraft: draft }, assessed, newer, current));
  expect(JSON.parse(strFromU8(archive['taxonomy-proposal.json'])).baseVersion).toBe(official.version);
  expect(archive['public/simulation/taxonomies/' + newer.version + '.json']).toBeDefined();
  expect(archive['public/simulation/personal.json']).toBeUndefined();
  const deprecated = { ...newer, indications: newer.indications.map((term) =>
    term.id === 'HEAD_ACHE' ? { ...term, status: 'deprecated' as const } : term) };
  await expect(packageAssessment({ ...bank, dictionaryDraft: { ...draft, dictionary: deprecated } }, assessed, deprecated, current))
    .rejects.toThrow('已停用分類');
  expect(unzipSync(await packageDictionary(draft, current))['index-proposal.json']).toBeUndefined();
});
