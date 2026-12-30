import { expect, test } from '@playwright/test';

test('teacher manages cases and medicines without the retired one-time import panels', async ({ page }) => {
  await page.goto('./admin/#otc-review');
  const nav = page.getByRole('navigation', { name: '教材管理入口' });
  await expect(nav.getByRole('link', { name: '案例題庫', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: '新增案例', exact: true })).toBeVisible();
  await expect(page.getByText('匯入既有疾病主題案例（個人隨機練習）', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '匯入疾病主題案例', exact: true })).toHaveCount(0);
  await page.getByText('Excel 批次匯入案例與共用藥品', { exact: true }).click();
  await expect(page.getByLabel('Excel 工作簿', { exact: true })).toBeVisible();

  await nav.getByRole('link', { name: '藥品與字典', exact: true }).click();
  await expect(page.getByRole('heading', { name: '共用藥品字典', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '新增藥品', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '使用 Excel 批次匯入', exact: true })).toBeVisible();
  await expect(page.getByText('一次登錄七組 2026 教材至共用藥品字典', { exact: true })).toHaveCount(0);
});
