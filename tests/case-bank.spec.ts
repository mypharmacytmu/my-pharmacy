import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { unzipSync, strFromU8 } from 'fflate';
import { expect, test } from '@playwright/test';
import { mergeLibraryIndex } from '../src/case-bank/library';
import { placementWorkbook } from '../src/case-bank/placements';

test('imports and updates cases, validates web assessments, and publishes an independent case library', async ({ page, browser }, info) => {
  page.setDefaultTimeout(7000);
  const file = info.outputPath('cases.xlsx');
  const changed = info.outputPath('updated.xlsx');
  const assessment = info.outputPath('assessment.zip');
  execFileSync(process.env.PHARMACY_PYTHON || 'python3', ['-c', `
from openpyxl import load_workbook
import sys
b=load_workbook(sys.argv[1])
cases, medicines, racks, course = b.worksheets
cases.cell(2,1,'PHASE2_OTC')
cases.cell(3,1,'PHASE2_RX')
cases.cell(3,13,'A10BA02; COMB_01')
for row in (2,3):
    cases.cell(row,14,'已核准')
b.remove(racks)
b.remove(course)
b.save(sys.argv[2])
cases.cell(3,15,'新版 RX 測試案例')
b.save(sys.argv[3])
`, 'docs/v25/My_Pharmacy_v25_教師案例編輯模板.xlsx', file, changed]);
  await page.goto('./admin/#import');
  await expect(page.getByText('我的編輯進度與備份')).toHaveCount(0);
  await expect(page.getByLabel('匯入模式')).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: '教材管理入口' });
  async function preview(path: string) {
    await page.getByLabel('Excel 工作簿').setInputFiles(path);
    await page.getByRole('button', { name: '驗證並預覽' }).click();
    await expect(page.getByRole('button', { name: '確認匯入' })).toBeEnabled();
  }
  async function apply() {
    await page.getByRole('button', { name: '確認匯入' }).click();
    await expect(page.getByText(/已匯入 2 題/)).toBeVisible();
  }
  await preview(file);
  await page.getByRole('heading', { name: '匯入預覽' }).locator('..').screenshot({ path: info.outputPath('phase2-import.png') });
  await apply();
  await preview(file);
  await expect(page.getByText('PHASE2_RX · 略過')).toBeVisible();
  await apply();

  await nav.getByRole('link', { name: '案例題庫' }).click();
  const rx = page.locator('.bank-list > li').filter({ hasText: 'PHASE2_RX' });
  await expect(rx).toHaveCount(1);
  await rx.getByRole('button', { name: '歷史版本' }).click();
  await expect(rx.locator('details')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('phase2-cases.png') });
  await page.getByRole('button', { name: '新增案例' }).click();
  await page.getByLabel('案例 ID').fill('WEB_OTC_CASE');
  await page.getByLabel('案例標題').fill('驗收 OTC 題');
  await page.getByLabel('題目／處方內容').fill('OTC 驗收題目');
  await page.getByLabel('教師解析').fill('OTC 驗收解析');
  await page.getByLabel('OTC 需求 ID', { exact: false }).fill('HEAD_ACHE');
  await page.getByLabel('OTC 過敏分類 ID', { exact: false }).fill('CLS_BASIC');
  await page.getByRole('button', { name: '儲存案例' }).click();
  await expect(page.getByText('驗收 OTC 題', { exact: true })).toBeVisible();

  await nav.getByRole('link', { name: '教師評量' }).click();
  await page.getByLabel('評量名稱').fill('多藥品處方評量');
  await page.getByLabel('教師代碼').fill('RX2501');
  await page.getByLabel('教師版本 ID').fill('phase2');
  await page.getByLabel(/PHASE2_RX/).check();
  await page.getByRole('button', { name: '檢查評量' }).click();
  await expect(page.getByText(/無法作答 1 題/)).toBeVisible();
  await page.getByRole('button', { name: '儲存評量草稿' }).click();
  await nav.getByRole('link', { name: '組卷格位' }).click();
  const bytes = placementWorkbook({ name: 'Rx', code: 'RX2501', version: 'phase2', selected: [], active: true, racks: [{
    rackId: 'RX-01', placements: [{ slotIndex: 0, medicineId: 'A10BA02', selectable: true },
      { slotIndex: 1, medicineId: 'COMB_01', selectable: true }],
  }] });
  await page.getByLabel('格位 Excel', { exact: true }).setInputFiles({ name: 'placement.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });
  await page.getByRole('button', { name: '預覽格位配置' }).click();
  await expect(page.getByText(/格位差異 · 新增 2/)).toBeVisible();
  await page.getByRole('button', { name: '確認套用格位' }).click();
  await expect(page.getByText(/格位草稿已更新/)).toBeVisible();
  await page.getByLabel('格位匯入方式').selectOption('append');
  await page.getByRole('button', { name: '預覽格位配置' }).click();
  await expect(page.getByRole('button', { name: '確認套用格位' })).toBeDisabled();
  await page.getByRole('button', { name: '取消格位匯入' }).click();
  await nav.getByRole('link', { name: '教師評量' }).click();
  await page.getByRole('button', { name: /RX2501/ }).click();
  await page.getByRole('button', { name: '檢查評量' }).click();
  await expect(page.getByText(/驗證通過 · 1 題/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('phase2-assessment.png'), fullPage: true });

  await page.goto('./admin/#import');
  await preview(changed);
  await expect(page.getByText(/PHASE2_RX · 更新/)).toBeVisible();
  await apply();
  await nav.getByRole('link', { name: '教師評量' }).click();
  await page.getByRole('button', { name: /RX2501/ }).click();
  await expect(page.getByText(/需要重新驗證/)).toBeVisible();
  await expect(page.getByLabel(/PHASE2_RX/)).toBeChecked();
  const assessmentDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '檢查並匯出' }).click();
  await (await assessmentDownload).saveAs(assessment);
  const assessmentZip = unzipSync(await readFile(assessment));
  expect(JSON.parse(strFromU8(assessmentZip['index-proposal.json'])).code).toBe('RX2501');

  await page.getByRole('button', { name: '新增空白評量' }).click();
  await page.getByLabel('評量名稱').fill('OTC 配置驗收');
  await page.getByLabel('教師代碼').fill('OT2501');
  await page.getByLabel(/PHASE2_OTC/).check();
  await page.getByLabel(/WEB_OTC_CASE/).check();
  await page.locator('ol li').last().getByRole('button', { name: '上移' }).click();
  await expect(page.locator('ol li').first()).toContainText('驗收 OTC 題');
  await page.getByRole('button', { name: '儲存評量草稿' }).click();
  await nav.getByRole('link', { name: '組卷格位' }).click();
  await page.getByLabel('組卷編號').selectOption({ index: 1 });
  await page.getByRole('combobox', { name: '藥品', exact: true }).selectOption('COMB_01');
  await page.getByRole('button', { name: '加入並儲存格位' }).click();
  await expect(page.getByText(/格位草稿已更新/)).toBeVisible();
  await nav.getByRole('link', { name: '教師評量' }).click();
  await page.getByRole('button', { name: /OT2501/ }).click();
  await page.getByRole('button', { name: '檢查評量' }).click();
  await expect(page.getByText(/可作答 1 題 · 無法作答 1 題/)).toBeVisible();
  await expect(page.getByText(/WEB_OTC_CASE 缺少完整可選作答組合/)).toBeVisible();
  await page.getByRole('button', { name: /RX2501/ }).click();
  await expect(page.getByText(/已套用 2 個格位/)).toBeVisible();
  await expect(page.getByLabel(/PHASE2_OTC/)).not.toBeChecked();

  await page.goto('./admin/#publish');
  // The assessment panel also has a checked PHASE2_RX checkbox until hash navigation renders.
  const release = page.getByRole('region', { name: '獨立發布案例與共用藥品' });
  const selectedCase = release.getByRole('checkbox', { name: /PHASE2_RX/ });
  const packageButton = release.getByRole('button', { name: '檢查並產生案例發布包' });
  await expect(selectedCase).not.toBeChecked();
  await expect(packageButton).toBeDisabled();
  await selectedCase.check();
  await expect(release.getByText(/已選 1 題/)).toBeVisible();
  await expect(release.getByRole('button', { name: '只匯出共用藥品更新包' })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('phase2-publish.png') });
  const libraryDownload = page.waitForEvent('download');
  await packageButton.click();
  const zipPath = info.outputPath('case-library.zip');
  await (await libraryDownload).saveAs(zipPath);
  const zip = unzipSync(await readFile(zipPath));
  const proposal = JSON.parse(strFromU8(zip['library-proposal.json']));
  expect(proposal.cases.map(({ id }: { id: string }) => id)).toEqual(['PHASE2_RX']);
  const [operation] = proposal.cases;
  const revisionFile = 'public/simulation/case-library/revisions/PHASE2_RX/' + operation.revision.revisionId + '.json';
  expect(JSON.parse(strFromU8(zip[revisionFile])).question.title).toBe('新版 RX 測試案例');
  expect(proposal.medicineCatalog).toBeDefined();
  expect(JSON.parse(strFromU8(zip['validation.json']))).toMatchObject({ result: 'passed', revisions: 1, caseChanges: 1 });
  expect(zip['public/simulation/index.json']).toBeUndefined();
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await other.route('**/simulation/case-library/index.json', async (route) => {
      await route.fulfill({ json: mergeLibraryIndex(await (await route.fetch()).json(), proposal) });
    });
    for (const [path, bytes] of Object.entries(zip).filter(([path]) => path.startsWith('public/simulation/'))) {
      await other.route('**/' + path.slice('public/'.length), (route) => route.fulfill({ contentType: 'application/json', body: Buffer.from(bytes) }));
    }
    await other.goto('./admin/#cases');
    await expect(other.locator('.bank-list > li').filter({ hasText: 'PHASE2_RX' })).toContainText('已正式發布');
  } finally { await context.close(); }

  await selectedCase.uncheck();
  const medicinesDownload = page.waitForEvent('download');
  await release.getByRole('button', { name: '只匯出共用藥品更新包' }).click();
  const medicinesPath = info.outputPath('medicine-update.zip');
  await (await medicinesDownload).saveAs(medicinesPath);
  const medicinesZip = unzipSync(await readFile(medicinesPath));
  const medicinesProposal = JSON.parse(strFromU8(medicinesZip['library-proposal.json']));
  expect(medicinesProposal.cases).toEqual([]);
  expect(medicinesProposal.medicineCatalog).toBeDefined();
  expect(Object.keys(medicinesZip).some((path) => path.includes('/revisions/'))).toBe(false);
});
