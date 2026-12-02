import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { unzipSync, strFromU8 } from 'fflate';
import { expect, test } from '@playwright/test';

const template = 'docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx';

test('teacher imports Excel, previews, exports a review ZIP, and restores a local backup', async ({ page }, info) => {
  const full = info.outputPath('phase1-fixture.xlsx');
  const increment = info.outputPath('case-bank-increment.xlsx');
  execFileSync('python3', ['-c', `
from openpyxl import load_workbook
import sys
book = load_workbook(sys.argv[1])
cases = book.worksheets[0]
for row in (2,3):
    cases.cell(row,14,'已核准')
cases.cell(3,13,'A10BA02; COMB_01')
book.save(sys.argv[2])
for sheet in book.worksheets[2:]:
    book.remove(sheet)
cases.cell(2,1,'OTC_INCREMENT_FIXTURE')
cases.delete_rows(3,1)
book.save(sys.argv[3])
`, template, full, increment]);

  await page.goto('./admin/');
  const nav = page.getByRole('navigation', { name: '教材管理入口' });
  await expect(page.getByRole('button', { name: '新增教材藥品' })).toBeVisible();
  await nav.getByRole('link', { name: 'Excel 匯入' }).click();
  await expect(page.getByLabel('Excel 工作簿')).toBeVisible();
  await page.screenshot({ path: info.outputPath('case-bank-home.png') });
  await page.getByLabel('Excel 工作簿').setInputFiles(full);
  await page.getByLabel('若案例 ID 已存在，建立新修訂並保留歷史').check();
  await page.getByRole('button', { name: '驗證並預覽' }).click();
  await expect(page.getByText(/讀取 2 題/)).toBeVisible();
  await expect(page.getByRole('button', { name: '確認匯入' })).toBeEnabled();
  await page.locator('.bank-preview').screenshot({ path: info.outputPath('case-bank-import.png') });
  await page.getByRole('button', { name: '確認匯入' }).click();
  await expect(page.getByText(/已匯入 2 題/)).toBeVisible();
  await page.getByLabel('匯入模式').selectOption('incremental');
  await page.getByLabel('Excel 工作簿').setInputFiles(increment);
  await page.getByRole('button', { name: '驗證並預覽' }).click();
  await expect(page.getByText(/讀取 1 題/)).toBeVisible();
  await page.getByRole('button', { name: '確認匯入' }).click();
  await expect(page.getByText(/已匯入 1 題/)).toBeVisible();

  await nav.getByRole('link', { name: '案例題庫管理' }).click();
  await expect(page.getByText(/OTC_INCREMENT_FIXTURE/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('case-bank-list.png') });
  const backupDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載我的編輯進度' }).click();
  const backup = info.outputPath('backup.json');
  await (await backupDownload).saveAs(backup);
  await page.getByLabel('從備份恢復編輯進度').setInputFiles(backup);
  await expect(page.getByText(/修訂鍵重疊 3 筆/)).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '確認取代草稿' }).click();
  await expect(page.getByText('備份已還原。')).toBeVisible();

  await nav.getByRole('link', { name: '評量管理與發布' }).click();
  await page.getByRole('button', { name: /DEMO31 · 啟用/ }).click();
  await expect(page.getByText(/DEMO31 · demo-teacher-v1/)).toBeVisible();
  await page.getByRole('button', { name: /RX2501/ }).click();
  await page.getByRole('button', { name: '檢查評量' }).click();
  await expect(page.getByText(/驗證通過 · 2 題/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('case-bank-release.png') });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '檢查並匯出' }).click();
  const path = info.outputPath('case-bank-release.zip');
  await (await download).saveAs(path);
  const zip = unzipSync(await readFile(path));
  expect(JSON.parse(strFromU8(zip['index-proposal.json'])).code).toBe('RX2501');
  expect(Object.keys(zip)).not.toContain('public/simulation/personal.json');
  expect(Object.keys(zip)).not.toContain('public/simulation/dialogue.json');

  await nav.getByRole('link', { name: '案例題庫管理' }).click();
  const fixtureRow = page.locator('.bank-list > li').filter({ hasText: /OTC_DEMO_01.*草稿/ });
  page.once('dialog', (dialog) => dialog.accept());
  await fixtureRow.getByRole('button', { name: '停用' }).click();
  await expect(fixtureRow.getByText(/停用 · 草稿/)).toBeVisible();
  await nav.getByRole('link', { name: '評量管理與發布' }).click();
  await page.getByRole('button', { name: /DEMO31 · 啟用/ }).click();
  await expect(page.getByText(/DEMO31 · demo-teacher-v1/)).toBeVisible();
  await page.route('**/simulation/index.json', async (route) => {
    const current = await (await route.fetch()).json();
    const proposal = JSON.parse(strFromU8(zip['index-proposal.json']));
    await route.fulfill({ json: { ...current, codes: { ...current.codes, [proposal.code]: proposal.entry } } });
  });
  for (const file of Object.keys(zip).filter((path) => path.startsWith('public/simulation/'))) {
    await page.route('**/' + file.slice('public/'.length), (route) => route.fulfill({
      contentType: 'application/json', body: Buffer.from(zip[file]),
    }));
  }
  await page.goto('./');
  await page.getByRole('button', { name: '教師指定藥局' }).click();
  await page.getByLabel('教師代碼').fill('RX2501');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await expect(page.getByLabel('學生姓名')).toBeVisible();

});
