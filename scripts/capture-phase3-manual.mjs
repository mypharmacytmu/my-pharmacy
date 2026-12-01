import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { select3DSlot } from '../tests/shelf-interaction.ts';
import { strFromU8, unzipSync } from 'fflate';

const base = process.env.PHARMACY_MANUAL_URL ?? 'http://127.0.0.1:4174/my-pharmacy/';
const output = process.env.PHARMACY_MANUAL_OUTPUT ?? 'docs/manual/screenshots/original';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.PHARMACY_CHROMIUM,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true });
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const shot = async (name, focus) => {
    if (focus) await focus.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, name + '.png') });
  };
  const { edition } = JSON.parse(await readFile('public/simulation/versions/demo-teacher-v1.json', 'utf8'));
  const medicine = edition.pharmacy.medicines.find(({ id }) => id === 'A10BA02');
  assert.ok(medicine);

  await page.goto(base);
  await page.locator('.cover img').evaluate(image => image.decode());
  await shot('01-home');
  await page.goto(new URL('admin/', base).href);
  await button('新增教材藥品').waitFor();
  await shot('02-admin');
  await button('新增教材藥品').click();
  await page.getByLabel('英文學名').fill(medicine.genericName);
  await page.getByLabel('劑量').fill(medicine.strength);
  await page.getByLabel(/^劑型/).selectOption(medicine.dosageFormId);
  await page.getByLabel('商品名', { exact: true }).fill('教材示範包裝');
  await page.getByLabel('OTC／RX 分類').selectOption('RX');
  await shot('03-medicine', page.getByLabel('英文學名'));
  await page.getByLabel('正面包裝圖片').setInputFiles({
    name: 'project-cover.webp',
    mimeType: 'image/webp',
    buffer: await readFile('public/images/pharmacy-cover.webp'),
  });
  await page.getByLabel('圖片顯示').selectOption('contain');
  await shot('04-image', page.getByLabel('圖片顯示'));
  await button('新增藥品').click();
  await page.getByLabel('主題名稱').fill('課堂示範');
  await page.getByLabel('主題代碼').fill('MAN25A');
  await page.getByRole('checkbox', { name: new RegExp(medicine.genericName, 'i') }).check();
  await shot('05-topic', button('儲存主題草稿'));
  await button('儲存主題草稿').click();
  await page.getByText('主題草稿已儲存').waitFor();
  await page.reload();
  await button('課堂示範').click();
  await shot('06-export', button('驗證並匯出發布包'));
  const zipDownload = page.waitForEvent('download');
  await button('驗證並匯出發布包').click();
  const zip = unzipSync(new Uint8Array(await readFile(await (await zipDownload).path())));
  const index = JSON.parse(strFromU8(zip['public/teaching/index.json']));
  assert.equal(index.codes.MAN25A.active, true);
  assert.ok(zip['public/teaching/' + index.codes.MAN25A.manifest]);
  assert.ok(Object.keys(zip).some(path => path.startsWith('public/teaching/images/')));

  // Serve the actual exported ZIP only in this browser context.
  await page.route('**/teaching/**', route => {
    const path = new URL(route.request().url()).pathname.split('/teaching/')[1];
    const file = zip['public/teaching/' + path];
    return file ? route.fulfill({
      body: Buffer.from(file), contentType: path.endsWith('.json') ? 'application/json' : 'image/webp',
    }) : route.continue();
  });
  await page.goto(base);
  await button('我要管理藥品').click();
  await page.getByRole('button', { name: /從已知的代碼進貨/ }).click();
  await page.getByLabel('教材代碼').fill('MAN25A');
  await button('預覽進貨').click();
  await page.getByText('新增 1 項').waitFor();
  await shot('07-import', button('確認進貨'));
  await button('確認進貨').click();
  await page.getByRole('heading', { name: '進貨完成' }).waitFor();
  await button('返回首頁').click();
  await button('我要管理藥品').click();
  await page.getByRole('button', { name: /管理藥品清單/ }).click();
  await page.getByText(medicine.genericName, { exact: true }).first().waitFor();
  await button('返回首頁').click();
  await page.getByRole('button', { name: /進入我的藥局/ }).click();
  await page.getByRole('heading', { name: '我的 C-05 3D 藥局' }).waitFor();
  for (const rack of ['OTC-03', 'OTC-04', 'OTC-05', 'RX-01', 'RX-02', 'RX-03']) {
    await button('＋ ' + rack).click();
  }
  await page.locator('canvas[data-scene-ready=true]').waitFor();
  assert.equal(await page.locator('.position-list button').count(), 8);
  await shot('08-c05', page.getByRole('heading', { name: '我的 C-05 3D 藥局' }));
  await button('RX-01').click();
  await button('開啟 RX-01 藥架').click();
  await button('選擇').click();
  const canvas = page.locator('canvas[data-scene-ready=true]');
  await canvas.waitFor();
  await shot('09-place', canvas);
  await select3DSlot(page, 0);
  await page.getByRole('list', { name: '格位資訊' }).getByText(new RegExp(medicine.genericName, 'i')).waitFor();
  await shot('10-stocked', page.getByRole('list', { name: '格位資訊' }));
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
