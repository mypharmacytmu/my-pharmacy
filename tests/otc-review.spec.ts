import { expect, test } from '@playwright/test';
test('teacher can filter clinical review drafts and simulate scores without publishing', async ({page}) => {
  await page.goto('./admin/#otc-review');
  await expect(page.getByRole('heading', { name: '匯入疾病主題案例' })).toBeVisible();
  await expect(page.getByText('顯示 10 / 10 題草稿')).toBeVisible();
  await expect(page.getByRole('navigation', { name: '教材管理入口' }).getByText('疾病主題案例庫')).toHaveCount(0);
  await page.getByLabel('疾病主題', {exact:true}).selectOption('Allergic Rhinitis / 過敏性鼻炎');
  await expect(page.getByText('顯示 1 / 10 題草稿')).toBeVisible();
  await page.getByText('駕車族的季節性鼻過敏', {exact:true}).click();
  await page.getByLabel('試算選擇商品').selectOption('AR2026:5');
  await page.getByText(/Assessment（20 分）/).click();
  await page.getByText(/Medication Safety（20 分）/).click();
  await page.getByText(/Patient Counseling（10 分）/).click();
  await expect(page.getByText(/試算：100 \/ 100/)).toBeVisible();
  await page.getByLabel('試算選擇商品').selectOption('AR2026:4');
  await expect(page.getByText(/試算：30 \/ 100/)).toBeVisible();
  await page.getByLabel('試算選擇商品').selectOption('AR2026:10');
  await expect(page.getByText('此品項待核對，暫不產生分數。')).toBeVisible();
});
