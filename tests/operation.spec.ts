import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { select3DSlot } from './shelf-interaction';
import { formLabel } from '../src/model';
import type { TeacherPublication } from '../src/simulation/teacher-publication';

const warning = '教學模擬用途，非實際用藥建議。';
const capture = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`manual-${name}.png`) });

const submit = (page: Page) => page.getByRole('button', { name: '提交答案', exact: true }).click();

async function openDemo(page: Page, path = './', randomValue?: number) {
  await page.addInitScript((seed) => {
    if (seed !== undefined) Math.random = () => seed;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const lines: string[] = [];
    Object.assign(window, { demoPngLines: lines });
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      lines.push(text);
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
    };
  }, randomValue);
  await page.goto(path);
  const index = await page.request.get('./simulation/index.json');
  expect(index.ok()).toBeTruthy();
  const { codes } = await index.json();
  const response = await page.request.get('./simulation/' + codes.DEMO31.manifest);
  expect(response.ok()).toBeTruthy();
  const publication: TeacherPublication = await response.json();
  return publication.edition;
}

async function startService(page: Page) {
  await page.getByRole('button', { name: '與病人對話', exact: true }).click();
  await page.getByRole('button', { name: '了解需求，開始服務' }).click();
}

async function pick(page: Page, rack: string, slot: number) {
  await page.getByRole('button', { name: rack, exact: true }).click();
  await select3DSlot(page, slot);
  await capture(page, rack.startsWith('RX') ? 'rx-label' : 'otc-label');
  await page.getByRole('dialog', { name: '藥品標籤' }).getByRole('button', { name: '確定選擇' }).click();
}

async function expectResults(page: Page, emptyPharmacyWarning = false) {
  await page.getByRole('button', { name: '結束營業，查看成果' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByText(/辛苦了！/)).toBeVisible();
  await expect(modal.getByText('完成 2 題', { exact: true })).toBeVisible();
  await expect(modal.getByText(/教師解析/)).toHaveCount(0);
  await capture(page, 'results');
  const score = await modal.locator('.result-score').innerText();
  if (emptyPharmacyWarning) expect(score).toBe('這間藥局怎麼甚麼都沒賣?');
  const download = page.waitForEvent('download');
  await modal.getByRole('button', { name: '下載成績卡', exact: true }).click();
  const card = await download;
  await card.saveAs(test.info().outputPath('manual-score-card.png'));
  expect(await sharp(await readFile((await card.path())!)).metadata())
    .toMatchObject({ format: 'png', width: 1800, height: 720 });
  const drawn = await page.evaluate(() => (window as unknown as { demoPngLines: string[] }).demoPngLines);
  expect(drawn).toContain('My Pharmacy v25｜成績卡');
  expect(drawn.join('')).toContain(warning);
  expect(drawn).toContain(score.replace('！', ''));
  expect(drawn.join('')).not.toContain('教師解析');
  await modal.getByRole('button', { name: '查看詳細解析' }).click();
  if (emptyPharmacyWarning) {
    await expect(modal.locator('.operation-summary').getByText('這間藥局怎麼甚麼都沒賣?', { exact: true })).toBeVisible();
    await expect(modal.getByText(/整體準確率/)).toHaveCount(0);
  } else {
    await expect(modal.getByText(/整體準確率 100.0%/)).toBeVisible();
  }
  await expect(modal.getByText(/教師解析/)).toHaveCount(2);
  await expect(modal.getByText('本題未附文獻連結。', {exact:true})).toHaveCount(2);
  const detailDownload = page.waitForEvent('download');
  await modal.getByRole('button', {name:'下載完整詳解',exact:true}).click();
  const detailFile = await detailDownload;
  expect(detailFile.suggestedFilename()).toBe('My-Pharmacy-詳細解析.txt');
  expect(await readFile((await detailFile.path())!, 'utf8')).toContain('教師解析');
  await capture(page, 'analysis');
}

test('teacher fixed order uses the five imported placements and rejects edit operations', async ({ page }) => {
  const edition = await openDemo(page);
  expect(edition.pharmacy.racks.flatMap(({ placements }) => placements)).toHaveLength(5);
  const otcId = edition.pharmacy.racks.find(rack => rack.rackId === 'OTC-02')!.placements.find(slot => slot.slotIndex === 0)!.medicineId;
  const rxId = edition.pharmacy.racks.find(rack => rack.rackId === 'RX-01')!.placements.find(slot => slot.slotIndex === 0)!.medicineId;
  // Synthetic image fixture: exact teaching identity feeds the package texture, without altering the assessment.
  const otc = edition.pharmacy.medicines.find(medicine => medicine.id === otcId)!;
  const packVersion = '4097d95a-274a-4040-b784-c8c56e81dcdf';
  await page.route('**/teaching/versions/' + packVersion + '.json', route => route.fulfill({ json: {
    schemaVersion: 1, version: packVersion, title: 'Photo fixture', medicines: [{
      genericName: otc.genericName, strength: otc.strength, dosageFormId: otc.dosageFormId,
      brand: 'OTCBrand', image: 'images/teacher-photo-fixture.png',
    }],
  } }));
  const fixture = await sharp({ create: { width: 80, height: 120, channels: 3, background: '#118855' } }).png().toBuffer();
  await page.route('**/teaching/images/teacher-photo-fixture.png', route => route.fulfill({ contentType: 'image/png', body: fixture }));
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    const urls: string[] = [];
    Object.assign(window, { teacherPhotoDraws: urls });
    CanvasRenderingContext2D.prototype.drawImage = function (...args: [CanvasImageSource, ...number[]]) {
      const source = args[0];
      if (source instanceof HTMLImageElement) urls.push(source.src);
      Reflect.apply(draw, this, args);
    };
  });
  // Published legacy sidecar uses the same display-only presentation as the Google reader.
  await page.route('**/simulation/dialogue/teacher/demo-teacher-v1.json', route => route.fulfill({ json: {
    schemaVersion: 1, personalSourceVersion: '', teacherVersion: edition.version, cases: {},
    teacherBrands: { [otcId]: 'OTCBrand', [rxId]: 'RXBrand' },
  } }));
  await page.getByRole('button', { name: '教師指定藥局', exact: true }).click();
  await page.getByLabel('教師代碼').fill('demo31');
  await expect(page.locator('.operation-entry').getByRole('note')).toHaveCount(0);
  await capture(page, 'teacher-code');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await expect(page.getByRole('status')).toHaveText('載入成功，準備開始！');
  await expect(page.locator('.operation-entry').getByRole('note')).toHaveCount(0);
  await expect(page.getByText(/demo-teacher-v1|依教師指定順序作答/)).toHaveCount(0);
  await page.getByLabel('學生姓名').fill('先前姓名');
  await page.getByRole('button', { name: '再來一次' }).click();
  await expect(page.getByLabel('教師代碼')).toHaveValue('');
  await page.getByLabel('教師代碼').fill('demo31');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await expect(page.getByLabel('學生姓名')).toHaveValue('');
  await page.getByLabel('學生姓名').fill('工程測試');
  await capture(page, 'teacher-name');
  await page.getByRole('button', { name: '開始評量' }).click();
  await expect(page.locator('.operation').getByRole('note')).toHaveCount(0);
  await expect(page.locator('[data-service-state]')).toHaveAttribute('data-service-state', 'entering');
  await expect(page.locator('output[aria-label="作答秒數"]')).toHaveCount(0);
  const scene = page.locator('[aria-label="3D 藥局總覽"]');
  await expect(scene.locator('canvas')).toHaveAttribute('data-scene-ready', 'true');
  await expect(scene.locator('.rack-tag').filter({ hasText: 'OTC-02' })).toBeVisible();
  await expect(scene.getByText(/調劑桌|櫃檯|員工入口|南側入口|顧客等候區|員工區/)).toHaveCount(0);
  await scene.screenshot({ path: test.info().outputPath('patient-arrival.png') });
  await expect(page.getByRole('button', { name: '開啟病人對話' })).toBeVisible();
  await scene.screenshot({ path: test.info().outputPath('patient-at-counter.png') });
  await page.getByRole('button', { name: '開啟病人對話' }).click();
  await capture(page, 'dialogue');
  await page.getByRole('button', { name: '了解需求，開始服務' }).click();
  await expect(page.getByText(edition.cases[0].prompt, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /藥局沒有賣|我要進貨/ })).toHaveCount(0);
  await pick(page, 'OTC-02', 0);
  await expect(page.getByRole('region', { name: '藥架目錄' }).getByRole('button', { name: /第 1 格/ })).toContainText('OTCBrand');
  const photo = page.getByRole('region', { name: '藥架目錄' }).locator('img[src$="teacher-photo-fixture.png"]');
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(80);
  await expect.poll(() => page.evaluate(() => (window as unknown as { teacherPhotoDraws: string[] }).teacherPhotoDraws.some(url => url.endsWith('teacher-photo-fixture.png')))).toBe(true);
  await expect(page.getByRole('list', { name: '已選品項' })).toContainText('OTCBrand');
  await expect.poll(() => page.evaluate(() => (window as unknown as {demoPngLines: string[]}).demoPngLines.join(''))).toContain('OTCBrand');
  await page.getByRole('list', { name: '已選品項' }).scrollIntoViewIfNeeded();
  await capture(page, 'otc-basket');
  await submit(page);
  await expect(page.getByText(/準確率 100.0%/)).toHaveCount(0);
  await expect(page.getByText('已完成這位病人的服務！')).toBeVisible();
  await capture(page, 'next');
  await page.getByRole('button', { name: '接待下一位' }).click();
  await startService(page);
  await expect(page.locator('.prescription-sheet')).toContainText(edition.cases[1].prompt);
  await capture(page, 'prescription');
  await pick(page, 'RX-01', 0);
  await expect(page.getByRole('list', { name: '已選品項' })).toContainText('RXBrand');
  await page.getByRole('list', { name: '已選品項' }).scrollIntoViewIfNeeded();
  await capture(page, 'rx-bag');
  await submit(page);
  await expect(page.getByText('處方三欄完全符合。')).toHaveCount(0);
  await expectResults(page);
  await expect(page.getByRole('dialog').getByText(/^作答：OTCBrand/)).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/^作答：RXBrand/)).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/^正確處方：RXBrand/)).toBeVisible();
  const drawnBrands = await page.evaluate(() => (window as unknown as { demoPngLines: string[] }).demoPngLines);
  expect(drawnBrands.some(line => line.startsWith('選用商品：') && line.includes('OTCBrand') && line.includes('RXBrand'))).toBe(true);
  await page.getByRole('dialog').getByRole('button', { name: '再來一次' }).click();
  await expect(page.getByLabel('教師代碼')).toHaveValue('');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('teacher restart confirms before discarding the active answer and starts a fresh session', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '教師指定藥局' }).click();
  async function load() {
    await page.getByLabel('教師代碼').fill('demo31');
    await page.getByRole('button', { name: '載入教師藥局' }).click();
    await expect(page.getByLabel('學生姓名')).toHaveValue('');
  }
  await load();
  await page.getByLabel('學生姓名').fill('上次作答');
  await page.getByRole('button', { name: '開始評量' }).click();
  await startService(page);
  await pick(page, 'OTC-02', 0);

  const restart = page.getByRole('button', { name: '再來一次' });
  page.once('dialog', (dialog) => dialog.dismiss());
  await restart.click();
  await expect(page.getByRole('list', { name: '已選品項' }).getByRole('listitem')).toHaveCount(1);

  const confirmation = page.waitForEvent('dialog');
  const click = restart.click();
  const dialog = await confirmation;
  expect(dialog.message()).toBe('確定要重新開始嗎？目前作答進度將不會保留。');
  await dialog.accept();
  await click;
  await expect(page.getByLabel('教師代碼')).toHaveValue('');
  await expect(page.locator('[data-service-state]')).toHaveCount(0);

  await load();
  await page.getByLabel('學生姓名').fill('重新作答');
  await page.getByRole('button', { name: '開始評量' }).click();
  await expect(page.getByText('第 1／2 題 · OTC')).toBeVisible();
  await expect(page.locator('output[aria-label="作答秒數"]')).toHaveCount(0);
  await startService(page);
  await expect(page.getByText('尚未選藥。')).toBeVisible();
});

test('personal uses self-stocked items with both imported questions', async ({ page }) => {
  const edition = await openDemo(page, './', 0.999999);
  const items = ['COMB_01', 'A10BA02'].map((id) => edition.pharmacy.medicines.find((m) => m.id === id)!);
  for (const medicine of items) {
    await page.getByRole('button', { name: '我要管理藥品' }).click();
    await page.getByRole('button', { name: /我要進貨/ }).click();
    await page.getByLabel('英文學名').fill(medicine.genericName);
    await page.getByLabel('劑量').fill(medicine.strength);
    if (medicine === items[0]) await page.getByLabel('商品名', { exact: true }).fill('工程測試商品名');
    await page.getByLabel(/^劑型/).selectOption(medicine.dosageFormId);
    await page.getByRole('button', { name: '新增藥品' }).click();
    await page.getByRole('button', { name: '返回首頁' }).click();
  }
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await expect(page.getByRole('heading', { name: '我的 C-05 3D 藥局' })).toBeVisible();
  await expect(page.getByRole('button', { name: /試玩 C-05|切換至舊版/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'OTC-01', exact: true }).click();
  await page.getByRole('button', { name: '開啟 OTC-01 藥架' }).click();
  for (const [slot, medicine] of [...items, items[0]].entries()) {
    await page.getByLabel('搜尋學名或商品名').fill(medicine.genericName);
    await page.getByRole('button', { name: '選擇', exact: true }).click();
    await select3DSlot(page, slot);
  }
  await page.getByRole('button', { name: '返回藥局總覽' }).click();
  await page.getByRole('button', { name: '開始營業' }).click();
  await page.getByRole('button', { name: /隨機個人練習/ }).click();
  await expect(page.locator('.operation').getByRole('note')).toHaveCount(0);
  await startService(page);
  await expect(page.getByText(edition.cases[0].prompt, { exact: true })).toBeVisible();
  await pick(page, 'OTC-01', 0);
  const catalogue = page.getByRole('region', { name: '藥架目錄' });
  await expect(catalogue.getByRole('button', { name: /第 1 格/ })).toContainText(items[0].genericName);
  await expect(catalogue.getByRole('button', { name: /第 3 格/ })).toContainText(items[0].genericName);
  await expect(catalogue.getByRole('button', { name: /第 3 格/ })).toContainText('工程測試商品名');
  await select3DSlot(page, 2);
  await expect(page.getByRole('dialog')).toContainText('商品名 Brand Name');
  await expect(page.getByRole('dialog')).toContainText('工程測試商品名');
  await page.getByRole('button', { name: '確定選擇' }).click();
  await expect(page.getByRole('list', { name: '已選品項' }).getByRole('listitem')).toHaveCount(1);
  await submit(page);
  await expect(page.getByText(/準確率 100.0%/)).toHaveCount(0);
  await expect(page.getByText('已完成這位病人的服務！')).toBeVisible();
  await page.getByRole('button', { name: '接待下一位' }).click();
  await startService(page);
  await expect(page.locator('.prescription-sheet')).toContainText(edition.cases[1].prompt);
  await pick(page, 'OTC-01', 1);
  await submit(page);
  await expect(page.getByText('處方三欄完全符合。')).toHaveCount(0);
  await expectResults(page);
});

test('empty personal stock retains both natural unavailability cases', async ({ page }) => {
  const edition = await openDemo(page);
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.getByRole('button', { name: '開始營業' }).click();
  await page.getByRole('button', { name: /隨機個人練習/ }).click();
  const remainingQuestions = [...edition.cases];
  for (let index = 0; index < edition.cases.length; index++) {
    await startService(page);
    const promptText = await page.locator('.operation-prompt').innerText();
    const questionIndex = remainingQuestions.findIndex(({ prompt }) => promptText.includes(prompt));
    expect(questionIndex).toBeGreaterThanOrEqual(0);
    remainingQuestions.splice(questionIndex, 1);
    await page.getByRole('button', { name: '抱歉，這個我們藥局沒有賣', exact: true }).click();
    await submit(page);
    await expect(page.getByText(/準確率 100.0%/)).toHaveCount(0);
    await expect(page.getByText('已完成這位病人的服務！')).toBeVisible();
    if (index === 0) await page.getByRole('button', { name: '接待下一位' }).click();
  }
  expect(remainingQuestions).toEqual([]);
  await expectResults(page, true);
});

test('my pharmacy offers a published assessment code and keeps the student racks and shortage handling', async ({ page }) => {
  const edition = await openDemo(page);
  const studentName = '個人藥局測試';
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.getByRole('button', { name: '開始營業' }).click();
  await expect(page.getByRole('button', { name: /隨機個人練習/ })).toBeVisible();
  await page.getByRole('button', { name: /輸入考卷代碼/ }).click();
  await page.getByLabel('考卷代碼').fill('demo31');
  await page.getByRole('button', { name: '載入考卷' }).click();
  await expect(page.getByRole('status')).toHaveText('載入成功，請輸入你的名字');
  await expect(page.getByLabel('你的名字')).toBeVisible();
  await expect(page.getByText(edition.version, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/發布順序|依題庫設定抽/)).toHaveCount(0);
  await page.getByLabel('你的名字').fill(studentName);
  await page.getByRole('button', { name: '使用我的藥局開始' }).click();
  await expect(page.getByText('固定考卷 · 我的藥局營業練習')).toBeVisible();
  await expect(page.getByText(edition.version, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/考卷代碼：|發布順序|依題庫設定抽/)).toHaveCount(0);
  await startService(page);
  await expect(page.getByText(edition.cases[0].prompt, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'OTC-02', exact: true }).click();
  await expect(page.getByText('此藥架尚未上架藥品。')).toBeVisible();
  await page.getByRole('button', { name: '抱歉，這個我們藥局沒有賣', exact: true }).click();
  await submit(page);
  await expect(page.getByText('已完成這位病人的服務！')).toBeVisible();
  await page.getByRole('button', { name: '接待下一位' }).click();
  await startService(page);
  await expect(page.locator('.prescription-sheet')).toContainText(edition.cases[1].prompt);
  await page.getByRole('button', { name: '抱歉，這個我們藥局沒有賣', exact: true }).click();
  await submit(page);
  await expect(page.getByText('已完成這位病人的服務！')).toBeVisible();
  await page.getByRole('button', { name: '結束營業，查看成果' }).click();
  const results = page.getByRole('dialog');
  await expect(results.getByRole('heading', { name: `${studentName}藥師，辛苦了！` })).toBeVisible();
  await results.getByRole('button', { name: '查看詳細解析' }).click();
  await expect(results.getByText(`學生姓名：${studentName}`, { exact: true })).toBeVisible();
  await expect(results.getByText(`案例來源版本：${edition.version}`, { exact: true })).toHaveCount(0);
  await expect(results.getByText(/考卷代碼：|發布順序|依題庫設定抽/)).toHaveCount(0);
});

test('personal assessment code errors stay in code mode and never fall back to random practice', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.getByRole('button', { name: '開始營業' }).click();
  await page.getByRole('button', { name: /輸入考卷代碼/ }).click();
  const code = page.getByLabel('考卷代碼');
  await code.fill('BAD');
  await page.getByRole('button', { name: '載入考卷' }).click();
  await expect(page.getByRole('alert')).toHaveText('請輸入六位英數混合的教師代碼。');
  await code.fill('ZZZ999');
  await page.getByRole('button', { name: '載入考卷' }).click();
  await expect(page.getByRole('alert')).toHaveText('找不到這組教師代碼。');

  await page.route('**/simulation/index.json', async (route) => {
    const response = await route.fetch();
    const index = await response.json();
    await route.fulfill({ json: { ...index, codes: { ...index.codes, DEMO31: { ...index.codes.DEMO31, active: false } } } });
  });
  await code.fill('DEMO31');
  await page.getByRole('button', { name: '載入考卷' }).click();
  await expect(page.getByRole('alert')).toHaveText('這組教師代碼已停用。');
  await expect(code).toBeVisible();
  await expect(page.locator('.operation')).toHaveCount(0);
});

test.describe('tablet touch and keyboard confirmation', () => {
  test.use({ viewport: { width: 900, height: 1050 }, hasTouch: true });

  test('catalogue locates boxes and only confirmed 3D picks change the draft', async ({ page }) => {
    const edition = await openDemo(page);
    await page.route('**/simulation/versions/demo-teacher-v1.json', async (route) => {
      const response = await route.fetch();
      const publication: TeacherPublication = await response.json();
      // Exercise an occupied but unavailable slot without changing the published fixture.
      const variant = structuredClone(publication);
      const pharmacy = {
        ...variant.edition.pharmacy,
        racks: variant.edition.pharmacy.racks.map((rack) => ({
          ...rack, placements: rack.placements.map((placement) => ({
            ...placement, selectable: placement.selectable && placement.medicineId !== 'A02AC01',
          })),
        })),
      };
      await route.fulfill({ json: { ...variant, edition: { ...variant.edition, pharmacy } } });
    });
    await page.getByRole('button', { name: '教師指定藥局', exact: true }).tap();
    await page.getByLabel('教師代碼').fill('DEMO31');
    await page.getByRole('button', { name: '載入教師藥局' }).tap();
    await page.getByLabel('學生姓名').fill('觸控驗收');
    await page.getByRole('button', { name: '開始評量' }).tap();
    await expect(page.getByRole('button', { name: '提交答案' })).toHaveCount(0);
    const marker = page.getByRole('button', { name: '開啟病人對話' });
    await expect(marker).toBeVisible();
    await marker.tap();
    await expect(page.getByRole('button', { name: '提交答案' })).toHaveCount(0);
    await page.getByRole('button', { name: '了解需求，開始服務' }).tap();

    const catalogue = page.getByRole('region', { name: '藥架目錄' });
    const dialog = page.getByRole('dialog', { name: '藥品標籤' });
    const confirm = dialog.getByRole('button', { name: '確定選擇' });
    const selected = page.getByRole('list', { name: '已選品項' }).getByRole('listitem');
    const patience = page.locator('.operation-patience progress');
    const rack = (id: string) => page.getByRole('button', { name: id, exact: true }).tap();
    const back = () => page.getByRole('button', { name: '返回藥局總覽' }).tap();
    const medicine = edition.pharmacy.medicines.find(({ id }) => id === 'N02BE01')!;

    await rack('OTC-01');
    await expect(catalogue.getByRole('button')).toHaveCount(2);
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await expect(page.getByRole('textbox')).toHaveCount(0);
    const row = catalogue.getByRole('button', { name: /第 2 格/ });
    await expect(row).toContainText(medicine.genericName);
    await expect(row).toContainText(medicine.strength);
    await expect(row).toContainText(formLabel(medicine.dosageFormId));
    await row.tap();
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog).toHaveCount(0);
    await expect(selected).toHaveCount(0);
    await select3DSlot(page, 0, true);
    await expect(dialog).toHaveCount(0);

    await select3DSlot(page, 1, true);
    await expect(dialog).toContainText('學名 Generic Name');
    await expect(dialog).toContainText(medicine.genericName);
    await expect(dialog).toContainText('劑量 Strength');
    await expect(dialog).toContainText('劑型 Dosage Form');
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
    await expect(selected).toHaveCount(0);
    const before = await patience.evaluate((bar: HTMLProgressElement) => bar.value);
    await expect.poll(() => patience.evaluate((bar: HTMLProgressElement) => bar.value)).toBeLessThan(before);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[tabindex="-1"]:focus').locator('[aria-label="OTC-01 3D 藥架"]')).toHaveCount(1);
    await expect(selected).toHaveCount(0);

    await select3DSlot(page, 1, true);
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(selected).toHaveCount(1);
    await select3DSlot(page, 2, true);
    await dialog.getByRole('button', { name: '取消', exact: true }).tap();
    await expect(selected).toHaveCount(1);
    await select3DSlot(page, 2, true);
    await confirm.tap();
    await expect(selected).toHaveCount(2);

    await back();
    await rack('OTC-02');
    await select3DSlot(page, 0, true);
    await expect(confirm).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(selected).toHaveCount(2);

    await back();
    await rack('OTC-04');
    await expect(catalogue).toContainText('不可選');
    await catalogue.getByRole('button').tap();
    await select3DSlot(page, 1, true);
    await expect(dialog).toHaveCount(0);
    await expect(selected).toHaveCount(2);
    await submit(page);
    await expect(page.getByText(/準確率 100.0%/)).toHaveCount(0);
  await expect(page.getByText('已完成這位病人的服務！')).toBeVisible();
    await page.getByRole('button', { name: '接待下一位' }).tap();

    await startService(page);
    await expect(page.getByRole('heading', { name: '藥袋' })).toBeVisible();
    await rack('OTC-02');
    await select3DSlot(page, 0, true);
    await confirm.tap();
    await expect(selected).toHaveCount(1);
    await back();
    await rack('RX-01');
    await select3DSlot(page, 0, true);
    await confirm.tap();
    await expect(selected).toHaveCount(1);
    await expect(selected).toContainText(edition.pharmacy.medicines.find(({ id }) => id === 'A10BA02')!.genericName);
    await submit(page);
    await expect(page.getByText('處方三欄完全符合。')).toHaveCount(0);
    await expect(catalogue.getByRole('button')).toHaveCount(1);
    await select3DSlot(page, 0, true);
    await expect(dialog).toHaveCount(0);
  });
});

test('reduced motion and repeat dialogue preserve the service clock across submission', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const base = new Date('2026-12-01T02:00:00Z').getTime();
  await page.clock.setFixedTime(base);
  await page.route('**/simulation/dialogue.json', (route) => route.fulfill({ json: {
    schemaVersion: 1, personalSourceVersion: 'demo-case-source-v1', teacherVersion: 'demo-teacher-v1',
    cases: {
      OTC_DEMO_01: { name: '欄位測試病人', speech: '這是與正式需求獨立的測試對話。' },
      RX_DEMO_01: { name: '欄位測試病人', speech: '這是與正式需求獨立的測試對話。' },
    },
  } }));
  await openDemo(page);
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.getByRole('button', { name: '開始營業' }).click();
  await page.getByRole('button', { name: /隨機個人練習/ }).click();
  const state = page.locator('[data-service-state]');
  const time = page.locator('output[aria-label="作答秒數"]');
  const marker = page.getByRole('button', { name: '開啟病人對話' });
  await expect(marker).toBeVisible();
  await expect(state).toHaveAttribute('data-service-state', 'waiting_for_dialog');
  await expect(time).toHaveCount(0);
  await marker.focus();
  await page.keyboard.press('Enter');
  await expect(state).toHaveAttribute('data-service-state', 'dialog_open');
  await expect(page.getByRole('dialog', { name: '欄位測試病人' })).toContainText('這是與正式需求獨立的測試對話。');
  await expect(page.locator('.operation-prompt')).toHaveCount(0);
  await expect(time).toHaveCount(0);
  await page.clock.setFixedTime(base + 30_000);
  await page.keyboard.press('Escape');
  await expect(state).toHaveAttribute('data-service-state', 'waiting_for_dialog');
  await marker.click();
  await page.getByRole('button', { name: '了解需求，開始服務' }).click();
  await expect(time).toHaveText('0.0');
  const patience = page.locator('.operation-patience');
  await expect(patience).toHaveAttribute('data-tone', 'green');
  await page.clock.setFixedTime(base + 61_000);
  await expect(time).toHaveText('31.0');
  await expect(patience).toHaveAttribute('data-tone', 'yellow');
  await page.getByRole('button', { name: '重看病人對話' }).click();
  await page.clock.setFixedTime(base + 79_000);
  await expect(time).toHaveText('49.0');
  await expect(patience).toHaveAttribute('data-tone', 'red');
  await page.getByRole('button', { name: '返回服務' }).click();
  await page.clock.setFixedTime(base + 94_000);
  await expect(time).toHaveText('64.0');
  await expect(patience).toHaveAttribute('data-tone', 'expired');
  await page.getByRole('button', { name: '抱歉，這個我們藥局沒有賣', exact: true }).click();
  await submit(page);
  await expect(state).toHaveAttribute('data-service-state', 'submitted');
  await page.clock.setFixedTime(base + 104_000);
  await expect(time).toHaveText('64.0');
  await expect(page.getByText(/教師解析|速度分/)).toHaveCount(0);
  await page.getByRole('button', { name: '接待下一位' }).click();
  await expect(time).toHaveCount(0);
  await startService(page);
  await expect(time).toHaveText('0.0');
  await expect(patience).toHaveAttribute('data-tone', 'green');
  await page.getByRole('button', { name: '抱歉，這個我們藥局沒有賣', exact: true }).click();
  await submit(page);
  await page.getByRole('button', { name: '結束營業，查看成果' }).click();
  await expect(page.locator('.result-score')).toHaveText('這間藥局怎麼甚麼都沒賣?');
});

test('teacher dialogue and requirements remain readable when WebGL cannot start', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, id: string, options?: object) {
        if (id.startsWith('webgl') || id === 'experimental-webgl') return null;
        return Reflect.apply(getContext, this, [id, options]);
      },
    });
  });
  const edition = await openDemo(page);
  await page.getByRole('button', { name: '教師指定藥局', exact: true }).click();
  await page.getByLabel('教師代碼').fill('DEMO31');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await page.getByLabel('學生姓名').fill('無 WebGL 驗收');
  await page.getByRole('button', { name: '開始評量' }).click();
  await expect(page.getByText(/無法顯示 3D 藥局|無法啟用 WebGL/)).toBeVisible();
  await startService(page);
  await expect(page.getByText(edition.cases[0].prompt, { exact: true })).toBeVisible();
});

test('new RX edition accepts a full medicine bag and reports it in the results and PNG', async ({ page }) => {
  const edition = await openDemo(page);
  const original: TeacherPublication = JSON.parse(await readFile('public/simulation/versions/demo-teacher-v1.json', 'utf8'));
  const version = 'rx-browser-fixture';
  const manifest = `versions/${version}.json`;
  await page.route('**/simulation/index.json', async (route) => {
    const response = await route.fetch();
    const index = await response.json();
    await route.fulfill({ json: { ...index, codes: { ...index.codes, RX2501: { active: true, manifest } } } });
  });
  await page.route(`**/simulation/${manifest}`, (route) => route.fulfill({
    json: {
      ...original,
      edition: {
        ...edition, version, rulesVersion: 'phase2a-2',
        cases: edition.cases.map((question) => {
          if (question.kind === 'otc') return question;
          const { answerMedicineId, ...fields } = question;
          return { ...fields, answerMedicineIds: [answerMedicineId, 'COMB_01'] };
        }),
      },
    },
  }));
  await page.getByRole('button', { name: '教師指定藥局' }).click();
  await page.getByLabel('教師代碼').fill('RX2501');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await page.getByLabel('學生姓名').fill('全對制驗收');
  await page.getByRole('button', { name: '開始評量' }).click();
  await startService(page);
  await pick(page, 'OTC-02', 0);
  await submit(page);
  await page.getByRole('button', { name: '接待下一位' }).click();
  await startService(page);
  await expect(page.getByText(/品項上限 5 ·/)).toBeVisible();

  const bag = page.getByRole('list', { name: '已選品項' }).getByRole('listitem');
  const overview = () => page.getByRole('button', { name: '返回藥局總覽' }).click();
  await pick(page, 'OTC-02', 0);
  await select3DSlot(page, 0);
  await page.getByRole('dialog', { name: '藥品標籤' }).getByRole('button', { name: '確定選擇' }).click();
  await expect(bag).toHaveCount(1);
  await overview();
  await pick(page, 'RX-01', 0);
  await expect(bag).toHaveCount(2);
  await overview();
  await pick(page, 'OTC-04', 1);
  await expect(bag).toHaveCount(3);
  await page.getByRole('button', { name: '移除 Calcium carbonate' }).click();
  await expect(bag).toHaveCount(2);
  await submit(page);
  await expectResults(page);
  const modal = page.getByRole('dialog');
  await expect(modal.getByText('處方完全正確。')).toBeVisible();
  await expect(modal.getByText(/正確選取：.*Metformin.*感冒靈|正確選取：.*感冒靈.*Metformin/)).toBeVisible();
  await expect(modal.getByText('未選到的必要藥品：無')).toBeVisible();
  await expect(modal.getByText('額外選取的藥品：無')).toBeVisible();
  const drawn = await page.evaluate(() => (window as unknown as { demoPngLines: string[] }).demoPngLines);
  expect(drawn).toContain('RX 全對 1／1 題');
});
