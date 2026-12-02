import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import readWorkbook from 'read-excel-file/node';
import { dictionaryWorkbook } from '../src/case-bank/dictionary-workbook';
import { validateDictionary } from '../src/case-bank/model';

test('teacher edits and downloads a dictionary, rechecks retained Excel, and restores backup on another device', async ({ page, browser }, info) => {
  await page.goto('./admin/#dictionary');
  await expect(page.getByText('網站已發布字典 case-bank-taxonomy-v1', { exact: true })).toBeVisible();
  const officialDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載目前正式字典 Excel' }).click();
  const officialFile = info.outputPath('dictionary-published.xlsx');
  await (await officialDownload).saveAs(officialFile);
  const book = await readWorkbook(officialFile);
  expect(book.map(({ sheet }) => sheet)).toEqual(['01_適應症', '02_藥理分類', '03_版本說明']);
  expect(book[2].data[1][1]).toBe('case-bank-taxonomy-v1');
  await page.screenshot({ path: info.outputPath('dictionary-home.png') });

  const official = validateDictionary(JSON.parse(await readFile('public/simulation/taxonomies/case-bank-taxonomy-v1.json', 'utf8')));
  const amendment = { ...official, drugClasses: [...official.drugClasses, { id: 'TEST_CLASS', label: '測試分類', status: 'active' as const }] };
  await page.getByLabel('上傳新版字典 Excel').setInputFiles({
    name: 'updated.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(dictionaryWorkbook(amendment, official.version, '未發布草稿')),
  });
  await expect(page.getByRole('heading', { name: '字典匯入預覽' })).toBeVisible();
  await page.getByRole('heading', { name: '字典匯入預覽' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('dictionary-preview.png') });
  await page.getByRole('button', { name: '確認套用至本機字典草稿' }).click();
  await expect(page.getByText('字典修改已儲存至本機草稿。')).toBeVisible();

  const incremental = info.outputPath('case-bank-unknown-taxonomy.xlsx');
  execFileSync('python3', ['-c', `
from openpyxl import load_workbook
import sys
b=load_workbook(sys.argv[1])
for s in b.worksheets[2:]:
    b.remove(s)
s=b.worksheets[0]
s.cell(2,1,'DICTIONARY_TEST_CASE')
s.cell(2,9,'HEAD_ACHE;TEST_INDICATION')
s.delete_rows(3,1)
b.save(sys.argv[2])
`, 'docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx', incremental]);
  const navigation = page.getByRole('navigation', { name: '教材管理入口' });
  await navigation.getByRole('link', { name: 'Excel 匯入' }).click();
  await page.getByLabel('匯入模式').selectOption('incremental');
  await page.getByLabel('Excel 工作簿').setInputFiles(incremental);
  await page.getByRole('button', { name: '驗證並預覽' }).click();
  await expect(page.getByText('找不到有效代碼：TEST_INDICATION')).toBeVisible();
  await page.getByRole('link', { name: '前往分類字典管理' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('dictionary-unknown.png') });
  await page.getByRole('link', { name: '前往分類字典管理' }).click();
  await page.getByRole('button', { name: '新增適應症' }).click();
  await page.getByLabel('分類 ID').fill('TEST_INDICATION');
  await page.getByLabel('顯示名稱').fill('測試適應症');
  await page.getByRole('button', { name: '儲存分類' }).click();
  await expect(page.getByText('測試適應症', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '新增藥理分類' }).click();
  await page.getByLabel('分類 ID').fill('TEST_CLASS_WEB');
  await page.getByLabel('顯示名稱').fill('網頁測試分類');
  await page.getByRole('button', { name: '儲存分類' }).click();
  await expect(page.getByText('網頁測試分類', { exact: true })).toBeVisible();

  const local = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載本機字典 Excel' }).click();
  const localPath = info.outputPath('dictionary-draft.xlsx');
  await (await local).saveAs(localPath);
  expect((await readWorkbook(localPath))[0].data.some((row) => row[0] === 'TEST_INDICATION')).toBe(true);
  await navigation.getByRole('link', { name: 'Excel 匯入' }).click();
  await page.getByRole('button', { name: '驗證並預覽' }).click();
  await expect(page.getByRole('button', { name: '確認匯入' })).toBeEnabled();
  await page.getByRole('button', { name: '確認匯入' }).click();
  await expect(page.getByText(/已匯入 1 題/)).toBeVisible();
  await navigation.getByRole('link', { name: '分類字典管理' }).click();
  await page.getByRole('button', { name: '引用 TEST_INDICATION' }).click();
  await expect(page.getByText(/TEST_INDICATION 引用 · 案例：DICTIONARY_TEST_CASE/)).toBeVisible();
  await page.getByRole('button', { name: '檢查並建立新版本' }).click();
  await page.getByRole('button', { name: '確認教師核准' }).click();
  await expect(page.getByText(/已核准待發布/)).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載我的編輯進度' }).click();
  const backup = info.outputPath('progress-backup.json');
  await (await download).saveAs(backup);
  const envelope = JSON.parse(await readFile(backup, 'utf8'));
  expect(envelope.schemaVersion).toBe(2);
  expect(envelope.bank.dictionaryDraft.baseVersion).toBe(official.version);
  const other = await browser.newContext();
  try {
    const restored = await other.newPage();
    await restored.goto('./admin/#dictionary');
    await restored.getByLabel('從備份恢復編輯進度').setInputFiles(backup);
    await expect(restored.getByRole('heading', { name: '恢復備份預覽' })).toBeVisible();
    await restored.getByRole('heading', { name: '恢復備份預覽' }).scrollIntoViewIfNeeded();
    await restored.screenshot({ path: info.outputPath('dictionary-backup.png') });
    await expect(restored.getByText('網頁測試分類', { exact: true })).toHaveCount(0);
    restored.once('dialog', (dialog) => dialog.accept());
    await restored.getByRole('button', { name: '確認取代草稿' }).click();
    await expect(restored.getByText('網頁測試分類', { exact: true })).toBeVisible();
    await restored.getByLabel('從備份恢復編輯進度').setInputFiles({
      name: 'bad-backup.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...envelope, baseDictionaryVersion: 'not-registered' })),
    });
    await expect(restored.getByRole('alert')).toContainText('原始字典版本尚未登錄');
    await expect(restored.getByText('網頁測試分類', { exact: true })).toBeVisible();
  } finally { await other.close(); }
});
