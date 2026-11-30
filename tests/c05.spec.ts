import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { c05Positions, c05View } from '../src/c05';
import { shelfView, type RackId } from '../src/model';
import { selectFirst3DSlot } from './shelf-interaction';

const overview = (page: Page) => page.getByLabel('3D 藥局總覽', { exact: true });
const ready = async (page: Page) => {
  await expect(page.locator('.scene canvas')).toHaveAttribute('data-scene-ready', 'true');
};
const back = (page: Page) =>
  page.getByRole('button', { name: '返回藥局總覽' }).click();

async function pickRack(page: Page, id: RackId, touch = false) {
  const canvas = overview(page).locator('canvas');
  await ready(page);
  const { width, height } = (await canvas.boundingBox())!;
  const { x, z } = c05Positions.find((position) => position.id === id)!;
  const camera = new PerspectiveCamera(shelfView.fov, width / height, shelfView.near);
  camera.position.set(...c05View.overview);
  camera.lookAt(...c05View.target);
  camera.zoom = Math.min(1, width / height / c05View.minAspect);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const point = new Vector3(x, 1.55, z).project(camera);
  const position = { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2 };
  if (touch) await canvas.tap({ position });
  else await canvas.click({ position });
  await expect(page.getByRole('heading', { name: new RegExp('^' + id) })).toBeVisible();
  await ready(page);
}

test('C-05 桌面總覽、入口、八架畫布選取及相機操作', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./?layout=c05');
  await expect(page.locator('.position-list button')).toHaveCount(8);
  await ready(page);
  await overview(page).screenshot({ path: info.outputPath('desktop-overview.png') });
  await page.getByRole('button', { name: '入口視角' }).click();
  await ready(page);
  await overview(page).screenshot({ path: info.outputPath('entrance.png') });
  const reset = page.getByRole('button', { name: '恢復預設視角' });
  await reset.click();
  await ready(page);
  const label = overview(page).getByText('OTC-03', { exact: true });
  const before = (await label.boundingBox())!;
  const canvas = overview(page).locator('canvas');
  const bounds = (await canvas.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 65, y + 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await label.boundingBox())!.x - before.x)).toBeGreaterThan(5);
  const rotated = (await label.boundingBox())!;
  await page.mouse.wheel(0, -260);
  await expect.poll(async () => Math.abs((await label.boundingBox())!.x - rotated.x)).toBeGreaterThan(3);
  await overview(page).screenshot({ path: info.outputPath('counter-area.png') });
  await reset.click();
  for (const { id } of c05Positions) {
    await pickRack(page, id);
    if (id === 'OTC-01' || id === 'OTC-05' || id === 'OTC-03') {
      await page.locator('.scene').screenshot({ path: info.outputPath(id + '.png') });
    }
    await back(page);
  }
  expect(errors).toEqual([]);
});

test('C-05 平板觸控選架、旋轉、雙指縮放及返回', async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({
    baseURL, viewport: { width: 1024, height: 768 },
    hasTouch: true, isMobile: true, deviceScaleFactor: 1,
  });
  try {
    const page = await context.newPage();
    await page.goto('./?layout=c05');
    await ready(page);
    await overview(page).screenshot({ path: info.outputPath('tablet-overview.png') });
    for (const id of ['OTC-01', 'OTC-05', 'OTC-03', 'RX-03'] as const) {
      await pickRack(page, id, true);
      await page.getByRole('button', { name: '返回藥局總覽' }).tap();
    }
    await ready(page);
    const canvas = (await overview(page).locator('canvas').boundingBox())!;
    const x = Math.round(canvas.x + canvas.width / 2);
    const y = Math.round(canvas.y + canvas.height / 2);
    const label = overview(page).getByText('OTC-03', { exact: true });
    const cdp = await context.newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', offsets: number[]) =>
      cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: offsets.map((offset, id) => ({ x: x + offset, y, id })),
      });
    const before = (await label.boundingBox())!;
    await touch('touchStart', [0]);
    await touch('touchMove', [30]);
    await touch('touchMove', [65]);
    await touch('touchEnd', []);
    await expect.poll(async () => Math.abs((await label.boundingBox())!.x - before.x)).toBeGreaterThan(5);
    const rotated = (await label.boundingBox())!;
    await touch('touchStart', [-32, 32]);
    await touch('touchMove', [-48, 48]);
    await touch('touchMove', [-65, 65]);
    await touch('touchEnd', []);
    await expect.poll(async () => Math.abs((await label.boundingBox())!.x - rotated.x)).toBeGreaterThan(3);
  } finally {
    await context.close();
  }
});

test('舊教材進貨、跨版上架與成果重載', async ({ page, browser }, info) => {
  await page.goto('./');
  await page.getByRole('button', { name: '我要管理藥品' }).click();
  await page.getByRole('button', { name: '從已知的代碼進貨' }).click();
  for (const code of ['AP4444', 'AP5555', 'DAPA22', 'TEST66']) {
    await page.getByLabel('教材代碼').fill(code);
    await page.getByRole('button', { name: '預覽進貨' }).click();
    await page.getByRole('button', { name: '確認進貨' }).click();
    await expect(page.getByRole('status')).toContainText('進貨完成');
  }
  await page.getByRole('button', { name: '返回首頁' }).click();
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.getByRole('button', { name: 'OTC-01', exact: true }).click();
  await page.getByRole('button', { name: '開啟 OTC-01 藥架' }).click();
  await page.getByRole('button', { name: '選擇', exact: true }).first().click();
  await selectFirst3DSlot(page);
  const slot = page.getByRole('list', { name: '格位資訊' }).getByRole('listitem').first();
  await expect(slot).not.toHaveText('1 · 空');
  const legacySlot = await slot.innerText();
  await back(page);
  await page.getByRole('button', { name: '試玩 C-05 場景' }).click();
  await pickRack(page, 'OTC-01');
  await expect(slot).toHaveText(legacySlot);
  await selectFirst3DSlot(page);
  await page.getByRole('button', { name: '替換', exact: true }).click();
  await page.getByRole('button', { name: '換成此藥品' }).last().click();
  await expect(slot).not.toHaveText(legacySlot);
  const replaced = await slot.innerText();
  await back(page);
  await pickRack(page, 'RX-03');
  await page.getByRole('button', { name: '選擇', exact: true }).first().click();
  await selectFirst3DSlot(page);
  await expect(slot).toHaveText(legacySlot);
  await back(page);
  await page.getByRole('button', { name: '切換至舊版場景' }).click();
  await expect(page.locator('.position-list button')).toHaveCount(7);
  await page.getByRole('button', { name: '試玩 C-05 場景' }).click();
  await pickRack(page, 'RX-03');
  await expect(slot).toHaveText(legacySlot);
  await back(page);

  const output = info.outputPath('c05.html');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載 HTML 成果' }).click();
  await (await downloading).saveAs(output);
  const offline = await browser.newContext({ offline: true });
  try {
    const viewer = await offline.newPage();
    if (process.env.PHARMACY_INLINE_OFFLINE) {
      const html = await readFile(output, 'utf8');
      await viewer.route('https://offline.invalid/c05.html', (route) =>
        route.fulfill({ contentType: 'text/html', body: html }),
      );
      await viewer.goto('https://offline.invalid/c05.html');
    } else {
      await viewer.goto(pathToFileURL(output).href);
    }
    await viewer.reload();
    await expect(viewer.locator('.position-list button')).toHaveCount(8);
    await viewer.getByRole('button', { name: 'OTC-01', exact: true }).click();
    await expect(viewer.getByRole('list', { name: '格位資訊' })).toContainText(replaced);
    await back(viewer);
    await viewer.getByRole('button', { name: 'RX-03', exact: true }).click();
    await expect(viewer.getByRole('list', { name: '格位資訊' })).toContainText(legacySlot);
  } finally {
    await offline.close();
  }
  await pickRack(page, 'OTC-01');
  await selectFirst3DSlot(page);
  await page.getByRole('button', { name: '丟棄', exact: true }).click();
  await expect(slot).toHaveText('1 · 空');
});
