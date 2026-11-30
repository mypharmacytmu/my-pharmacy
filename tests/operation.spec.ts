import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { select3DSlot } from './shelf-interaction';
import type { PersonalPracticeResource } from '../src/operation/data';
import type { MedicineReference, OtcCase, PrescriptionCase } from '../src/simulation/model';
import type { TeacherPublication } from '../src/simulation/teacher-publication';

const make = (id: string, label: string, name: string): MedicineReference => ({
  id, genericName: name, strength: '1 unit', dosageFormId: 'tablet', indicationIds: [label],
});
const first = make('fixture-a', 'tag-a', 'Abstract Alpha');
const second = make('fixture-b', 'tag-b', 'Abstract Beta');
const taxonomy = {
  taxonomyVersion: 'demo-taxonomy',
  indications: ['tag-a', 'tag-b', 'tag-c'].map((id) => ({ id, label: 'Abstract ' + id })),
  drugClasses: [],
};
const otc: OtcCase = {
  id: 'alpha-otc', kind: 'otc', title: 'DEMO｜抽象 OTC', prompt: 'Abstract requirement A', explanation: 'Abstract explanation',
  requiredIndicationIds: ['tag-a'], allergyDrugClassIds: [], pregnancy: 'no',
  maxDistinctMedicines: 1, targetSeconds: 60, allowPersonalPractice: true,
};
const rx: PrescriptionCase = {
  id: 'beta-rx', kind: 'prescription', title: 'DEMO｜抽象 RX', prompt: 'Abstract prescription prompt',
  explanation: 'Abstract prescription explanation', targetSeconds: 60, allowPersonalPractice: true, answerMedicineId: second.id,
};
const version = 'demo-operation';
const source = { schemaVersion: 2, rulesVersion: 'phase2a-1', taxonomy, version } as const;
const teacher: TeacherPublication = {
  edition: {
    ...source, cases: [otc, rx],
    pharmacy: {
      source: 'teacher', layoutVersion: 'c05', medicines: [first, second],
      racks: [{ rackId: 'RX-03', placements: [
        { slotIndex: 0, medicineId: second.id, selectable: true },
        { slotIndex: 1, medicineId: first.id, selectable: true },
        { slotIndex: 2, medicineId: first.id, selectable: false },
      ] }],
    },
  },
  schedule: { kind: 'fixed', caseIds: [rx.id, otc.id] },
  review: { taxonomyVersion: taxonomy.taxonomyVersion, approvedCaseIds: [otc.id, rx.id] },
};
const noSupply = '抱歉，這個我們藥局沒有賣';
test.use({ actionTimeout: 8_000 });

async function personalResource(page: Page, cases: readonly OtcCase[] = [otc], useMappings = true) {
  const resource: PersonalPracticeResource = {
    source: { ...source, cases, medicines: [first, second] },
    config: {
      version: 'demo-list', sourceVersion: version, taxonomyVersion: taxonomy.taxonomyVersion,
      approvedCaseIds: cases.map(({ id }) => id), targetCounts: { otc: cases.length, prescription: 0 },
    },
    bindings: useMappings ? [first, second].map((medicine) => ({ identity: medicine, teachingMedicineId: medicine.id })) : [],
  };
  await page.route('**/simulation/personal.json', (route) => route.fulfill({ json: resource }));
}

async function teacherResource(page: Page, publication = teacher) {
  await page.route('**/simulation/index.json', (route) => route.fulfill({
    json: { schemaVersion: 2, codes: { DEMO01: { active: true, manifest: `versions/${version}.json` } } },
  }));
  await page.route(`**/simulation/versions/${version}.json`, (route) => route.fulfill({ json: publication }));
}

async function enterTeacher(page: Page, name: string) {
  await page.goto('./');
  await startTeacher(page, name);
}

async function enterTeacherFromHome(page: Page) {
  await page.getByRole('button', { name: '返回首頁' }).click();
  await startTeacher(page, 'Fixture Participant');
}

async function startTeacher(page: Page, name: string) {
  await page.getByRole('button', { name: '教師指定藥局', exact: true }).click();
  await page.getByLabel('教師代碼').fill('demo01');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await page.getByLabel('學生姓名').fill(name);
  await page.getByRole('button', { name: '開始評量' }).click();
}

const submit = (page: Page) => page.getByRole('button', { name: '提交答案', exact: true }).click();
const shelf = (page: Page, name = 'OTC-01') => page.getByRole('button', { name, exact: true }).click();

async function addInventory(page: Page, items = [first, second], placements = [items[0], ...items]) {
  await page.goto('./');
  for (const medicine of items) {
    await page.getByRole('button', { name: '我要管理藥品' }).click();
    await page.getByRole('button', { name: /我要進貨/ }).click();
    await page.getByLabel('英文學名').fill(medicine.genericName);
    await page.getByLabel('劑量').fill(medicine.strength);
    await page.getByLabel(/^劑型/).selectOption('tablet');
    await page.getByRole('button', { name: '新增藥品' }).click();
    await page.getByRole('button', { name: '返回首頁' }).click();
  }
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.getByRole('button', { name: '試玩 C-05 場景' }).click();
  await shelf(page);
  for (const [index, medicine] of placements.entries()) {
    await page.getByLabel('搜尋學名或商品名').fill(medicine.genericName);
    await page.getByRole('button', { name: '選擇', exact: true }).click();
    await select3DSlot(page, index);
  }
  await page.getByRole('button', { name: '返回藥局總覽' }).click();
}

test('personal starts from real free-plan placements, edits a draft, and keeps inventory', async ({ page }) => {
  const again = { ...otc, id: 'again', title: 'DEMO｜已有完整解' };
  await personalResource(page, [otc, again]);
  await teacherResource(page);
  await addInventory(page);
  await page.getByRole('button', { name: '開始營業' }).click();
  await expect(page.getByRole('heading', { name: otc.title, exact: true })).toBeVisible();
  await submit(page);
  await expect(page.getByRole('alert')).toContainText('請先選取');
  await shelf(page);
  await select3DSlot(page, 0);
  await select3DSlot(page, 1);
  const selected = page.getByRole('list', { name: '已選品項' });
  await expect(selected.getByRole('listitem')).toHaveCount(1);
  await select3DSlot(page, 2);
  await submit(page);
  await expect(page.getByRole('alert')).toContainText('超過本題品項上限');
  await expect(selected.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: '移除 Abstract Beta' }).click();
  await submit(page);
  await expect(page.getByText(/準確率 100.0%/)).toBeVisible();
  await expect(page.getByRole('button', { name: /選取 Abstract Alpha/ }).first()).toBeDisabled();
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('尚未選藥。')).toBeVisible();
  await page.getByRole('button', { name: noSupply }).click();
  await submit(page);
  await expect(page.getByText('庫存有完整解，本次無法供應判斷不正確。')).toBeVisible();
  await page.getByRole('button', { name: '查看整場結果' }).click();
  await expect(page.getByText(/整體準確率 50.0%/)).toBeVisible();
  const png = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載 PNG', exact: true }).click();
  expect(await sharp(await readFile((await (await png).path())!)).metadata()).toMatchObject({ format: 'png', width: 1800 });
  await page.getByRole('button', { name: '離開營業模式' }).click();
  await shelf(page);
  await expect(page.getByRole('list', { name: '格位資訊' })).toContainText('3 · Abstract Beta');
  await enterTeacherFromHome(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '離開營業模式' }).click();
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await shelf(page);
  await expect(page.getByRole('list', { name: '格位資訊' })).toContainText('3 · Abstract Beta');
});

test('personal retains naturally unsolvable cases and third/fourth submissions only show the notice', async ({ page }) => {
  const cases = Array.from({ length: 4 }, (_, i) => ({ ...otc, id: 'case-' + i, title: 'DEMO｜無解 ' + (i + 1) }));
  await personalResource(page, cases);
  await page.goto('./?layout=c05');
  await page.getByRole('button', { name: '開始營業' }).click();
  await expect(page.getByText(/預定 4 題，\s*實際 4 題/)).toBeVisible();
  for (let i = 0; i < cases.length; i++) {
    await page.getByRole('button', { name: noSupply }).click();
    if (i === 0) {
      await page.getByRole('button', { name: '取消無法供應' }).click();
      await submit(page);
      await expect(page.getByRole('alert')).toContainText('請先選取');
      await page.getByRole('button', { name: noSupply }).click();
    }
    await submit(page);
    await expect(page.getByText('正確判斷無法供應。')).toBeVisible();
    await expect(page.getByText('你的藥局好像什麼都沒賣！')).toHaveCount(i > 1 ? 1 : 0);
    await page.getByRole('button', { name: i === 3 ? '查看整場結果' : '下一題' }).click();
  }
  await expect(page.getByText(/整體準確率 100.0%/)).toBeVisible();
});

test('personal lacks a playable case when needed mapping is missing, without calling it no stock', async ({ page }) => {
  await personalResource(page, [otc], false);
  await addInventory(page, [first]);
  await page.getByRole('button', { name: '開始營業' }).click();
  await expect(page.getByRole('status')).toContainText('資料不足');
  await expect(page.getByRole('status')).toContainText('這不代表庫存不足');
  await expect(page.getByRole('button', { name: '提交答案' })).toHaveCount(0);
});

test('teacher fixed order, readonly slots, touch-compatible selection and exact PNG report', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
  try {
    context.setDefaultTimeout(8_000);
    const page = await context.newPage();
    const other = await context.newPage();
    await teacherResource(page);
    await teacherResource(other);
    const writes: string[] = [];
    page.on('request', (req) => { if (req.method() !== 'GET') writes.push(req.url()); });
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.fillText;
      const calls: string[] = [];
      Object.assign(window, { pngCalls: calls });
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width) {
        calls.push(text);
        if (width === undefined) original.call(this, text, x, y);
        else original.call(this, text, x, y, width);
      };
    });
    await enterTeacher(page, 'Fixture Student A');
    await enterTeacher(other, 'Fixture Student B');
    for (const student of [page, other]) {
      await expect(student.getByRole('heading', { name: rx.title, exact: true })).toBeVisible();
      await expect(student.getByRole('button', { name: noSupply })).toHaveCount(0);
    }
    await submit(page);
    await expect(page.getByRole('alert')).toHaveText('請先選取藥品。');
    await page.getByRole('button', { name: '入口視角' }).tap();
    await page.getByRole('button', { name: '恢復預設視角' }).tap();
    await page.getByRole('button', { name: 'RX-03', exact: true }).tap();
    await expect(page.getByRole('button', { name: /第 3 格/ })).toBeDisabled();
    await select3DSlot(page, 2, true);
    await expect(page.getByText('尚未選藥。')).toBeVisible();
    await select3DSlot(page, 0, true);
    await select3DSlot(page, 1, true);
    await expect(page.getByRole('list', { name: '已選品項' })).toContainText('Abstract Alpha');
    await expect(page.getByRole('list', { name: '已選品項' }).getByRole('listitem')).toHaveCount(1);
    await submit(page);
    await expect(page.getByText('不符欄位：學名')).toBeVisible();
    await page.getByRole('button', { name: '下一題' }).click();
    await expect(page.getByRole('heading', { name: otc.title, exact: true })).toBeVisible();
    await expect(other.getByRole('heading', { name: rx.title, exact: true })).toBeVisible();
    await expect(other.getByText('尚未選藥。')).toBeVisible();
    await shelf(page, 'RX-03');
    await select3DSlot(page, 1, true);
    await submit(page);
    await page.getByRole('button', { name: '查看整場結果' }).click();
    await expect(page.getByText('總分 120.0／200.0 · 百分制 60.0')).toBeVisible();
    const png = page.waitForEvent('download');
    await page.getByRole('button', { name: '下載 PNG', exact: true }).click();
    const binary = await readFile((await (await png).path())!);
    expect(await sharp(binary).metadata()).toMatchObject({ format: 'png', width: 1800 });
    expect(await page.evaluate(() => (window as unknown as { pngCalls: string[] }).pngCalls))
      .toEqual(expect.arrayContaining(['學生姓名：Fixture Student A', '總分 120.0／200.0 · 百分制 60.0']));
    expect(writes).toEqual([]);
    await page.reload();
    await expect(page.getByRole('heading', { name: '整場營業結果' })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('teacher pool is refused before student entry', async ({ page }) => {
  await teacherResource(page, { ...teacher, schedule: { kind: 'pool', caseIds: [otc.id, rx.id], counts: { otc: 1, prescription: 1 } } });
  await page.goto('./');
  await page.getByRole('button', { name: '教師指定藥局', exact: true }).click();
  await page.getByLabel('教師代碼').fill('DEMO01');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await expect(page.getByRole('alert')).toContainText('出題方式目前不受支援');
  await expect(page.getByLabel('學生姓名')).toHaveCount(0);
});

test('tab switch, simulated sleep and cancelled leave retain timing; next question starts at zero', async ({ page, context }) => {
  await page.clock.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  await personalResource(page, [otc, { ...otc, id: 'next', title: 'DEMO｜下一題' }]);
  await page.goto('./?layout=c05');
  await page.getByRole('button', { name: '開始營業' }).click();
  const time = page.getByLabel('作答秒數');
  await expect(time).toHaveText(/^0\.[0-9]$/);
  const other = await context.newPage();
  await other.bringToFront();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await new Promise((done) => setTimeout(done, 1_100));
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await expect.poll(async () => Number(await time.textContent())).toBeGreaterThanOrEqual(1);
  await page.clock.setSystemTime(new Date('2026-01-01T10:01:09Z'));
  await page.bringToFront();
  await expect.poll(async () => Number(await time.textContent())).toBeGreaterThanOrEqual(68);
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: '離開營業模式' }).click();
  await expect(page.getByRole('heading', { name: otc.title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: noSupply }).click();
  await submit(page);
  const frozen = Number(await time.textContent());
  await page.clock.setSystemTime(new Date('2026-01-01T10:03:00Z'));
  expect(Number(await time.textContent())).toBe(frozen);
  await page.getByRole('button', { name: '下一題' }).click();
  await expect.poll(async () => Number(await time.textContent())).toBeLessThan(2);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: '離開營業模式' }).click();
  await expect(page.getByRole('button', { name: '開始營業' })).toBeVisible();
  await page.getByRole('button', { name: '開始營業' }).click();
  await page.getByRole('button', { name: noSupply }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload();
  await expect(page.getByRole('button', { name: '開始營業' })).toBeVisible();
  await expect(page.getByRole('button', { name: '取消無法供應' })).toHaveCount(0);
  await other.close();
});

test('published build does not include personal or teacher fixture data', async ({ page }) => {
  await page.goto('./?layout=c05');
  await page.getByRole('button', { name: '開始營業' }).click();
  await expect(page.getByRole('status')).toContainText('沒有發布教師核准的個人練習案例');
  await page.getByRole('button', { name: '返回首頁' }).click();
  await page.getByRole('button', { name: '教師指定藥局', exact: true }).click();
  await page.getByLabel('教師代碼').fill('DEMO01');
  await page.getByRole('button', { name: '載入教師藥局' }).click();
  await expect(page.getByRole('alert')).toContainText('沒有發布教師評量');
  await expect(page.getByLabel('學生姓名')).toHaveCount(0);
});

test('personal review separates the selected safety violation from the actual supply gap', async ({ page }) => {
  const question: OtcCase = {
    ...otc, requiredIndicationIds: ['tag-a', 'tag-c'], maxDistinctMedicines: 2,
    allergyDrugClassIds: ['class-block'],
  };
  const resource: PersonalPracticeResource = {
    source: {
      ...source, cases: [question],
      taxonomy: { ...taxonomy, drugClasses: [
        { id: 'class-safe', label: 'Abstract safe' }, { id: 'class-block', label: 'Abstract blocked' },
      ] },
      medicines: [{ ...first, drugClassId: 'class-safe' }, { ...second, drugClassId: 'class-block' }],
    },
    config: {
      version: 'demo-safety', sourceVersion: version, taxonomyVersion: taxonomy.taxonomyVersion,
      approvedCaseIds: [otc.id], targetCounts: { otc: 1, prescription: 0 },
    },
    bindings: [first, second].map((medicine) => ({ identity: medicine, teachingMedicineId: medicine.id })),
  };
  await page.route('**/simulation/personal.json', (route) => route.fulfill({ json: resource }));
  await addInventory(page);
  await page.getByRole('button', { name: '開始營業' }).click();
  await shelf(page);
  await select3DSlot(page, 0);
  await select3DSlot(page, 2);
  await submit(page);
  await expect(page.getByText(/^準確率 50.0%/)).toBeVisible();
  await expect(page.getByText(/安全違規：Abstract Beta.*符合案例過敏分類/)).toBeVisible();
  await expect(page.getByText('可選合格庫存缺口：Abstract tag-c')).toBeVisible();
  await expect(page.getByText('藥局供應能力：無完整可行解。')).toBeVisible();
});

test('Beta: catalogue-only stock is unavailable, then a new run sees the shelf edit and charges redundancy', async ({ page }) => {
  const question = { ...otc, requiredIndicationIds: ['tag-b'], maxDistinctMedicines: 2 };
  await personalResource(page, [question]);
  await addInventory(page, [first, second], [first, first]);
  await page.getByRole('button', { name: '開始營業' }).click();
  await shelf(page);
  await select3DSlot(page, 2);
  await expect(page.getByText('尚未選藥。')).toBeVisible();
  await page.getByRole('button', { name: noSupply }).click();
  await submit(page);
  await expect(page.getByText('正確判斷無法供應。')).toBeVisible();
  await page.getByRole('button', { name: '離開營業模式' }).click();

  await shelf(page);
  await page.getByLabel('搜尋學名或商品名').fill(second.genericName);
  await page.getByRole('button', { name: '選擇', exact: true }).click();
  await select3DSlot(page, 2);
  await page.getByRole('button', { name: '返回藥局總覽' }).click();
  await page.getByRole('button', { name: '開始營業' }).click();
  await shelf(page);
  await select3DSlot(page, 0);
  await select3DSlot(page, 2);
  await submit(page);
  await expect(page.getByText(/^準確率 90.0%/)).toBeVisible();
  await expect(page.getByText('冗餘品項：1')).toBeVisible();
  await expect(page.getByText('藥局供應能力：可完整供應。')).toBeVisible();
});

test('Beta: teacher UI rejects unknown, disabled, colliding, invalid and unscorable payloads', async ({ page }) => {
  const v2 = (code: string, active = true) => ({
    schemaVersion: 2, codes: { [code]: { active, manifest: `versions/${version}.json` } },
  });
  let index: unknown = v2('DEMO01');
  let publication: unknown = teacher;
  let manifestReads = 0;
  await page.route('**/simulation/index.json', (route) => route.fulfill({ json: index }));
  await page.route(`**/simulation/versions/${version}.json`, (route) => {
    manifestReads++;
    return route.fulfill({ json: publication });
  });
  await page.goto('./');
  await page.getByRole('button', { name: '教師指定藥局', exact: true }).click();
  async function rejected(code: string, message: string) {
    await page.getByLabel('教師代碼').fill(code);
    await page.getByRole('button', { name: '載入教師藥局' }).click();
    await expect(page.getByRole('alert')).toHaveText(message);
    await expect(page.getByLabel('學生姓名')).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
  }
  const invalid = '教師評量資料未通過驗證，請聯絡教師。';
  await rejected('NO', '請輸入六位英數混合的教師代碼。');
  await rejected('NONE01', '找不到這組教師代碼。');
  index = v2('DEMO01', false);
  await rejected('DEMO01', '這組教師代碼已停用。');
  index = v2('AP4444');
  await rejected('AP4444', invalid);
  expect(manifestReads).toBe(0);

  index = v2('DEMO01');
  publication = { ...teacher, edition: { ...teacher.edition, version: 'wrong' } };
  await rejected('DEMO01', invalid);
  publication = {
    ...teacher, edition: { ...teacher.edition, cases: [{ ...otc, requiredIndicationIds: ['tag-c'] }, rx] },
  };
  await rejected('DEMO01', invalid);
  publication = {
    ...teacher, edition: {
      ...teacher.edition,
      taxonomy: { ...taxonomy, drugClasses: [{ id: 'class-fixture', label: 'Abstract class' }] },
      cases: [{ ...otc, allergyDrugClassIds: ['class-fixture'] }, rx],
    },
  };
  await rejected('DEMO01', invalid);
  expect(manifestReads).toBe(3);
});

test('Beta: long Chinese results produce complete ordered nonblank PNG pages without leaking private data', async ({ page }, info) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const student = '私密驗收姓名' + 'UnbrokenStudentName'.repeat(30) + '姓名尾端';
  const explanation = '逐題說明測試'.repeat(210) + '解析尾端';
  const publication = { ...teacher, edition: { ...teacher.edition, cases: [{ ...otc, explanation }, rx] } };
  await teacherResource(page, publication);
  const requests: { method: string; url: string; body: string | null }[] = [];
  page.on('request', (request) => requests.push({ method: request.method(), url: request.url(), body: request.postData() }));
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText;
    const records: string[] = [];
    Object.assign(window, { betaPngLines: records });
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, width) {
      records.push(text);
      if (width === undefined) original.call(this, text, x, y);
      else original.call(this, text, x, y, width);
    };
  });
  await enterTeacher(page, student);
  await shelf(page, 'RX-03');
  await select3DSlot(page, 0);
  await submit(page);
  await expect(page.getByText('處方三欄完全符合。')).toBeVisible();
  await page.getByRole('button', { name: '下一題' }).click();
  await shelf(page, 'RX-03');
  await select3DSlot(page, 0);
  await submit(page);
  await expect(page.getByText(/^準確率 0.0%/)).toBeVisible();
  await page.getByRole('button', { name: '查看整場結果' }).click();
  const summary = page.locator('.operation-summary');
  await expect(summary.getByText('學生姓名：' + student, { exact: true })).toBeVisible();
  const expected = await summary.locator(':scope > p, article h3, article p').allTextContents();

  const pages = page.getByRole('button', { name: /下載 PNG 第/ });
  const count = await pages.count();
  expect(count).toBeGreaterThan(1);
  const drawn: string[] = [];
  for (let i = 0; i < count; i++) {
    await page.evaluate(() => { (window as unknown as { betaPngLines: string[] }).betaPngLines.length = 0; });
    const downloading = page.waitForEvent('download');
    await pages.nth(i).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toMatch(new RegExp(`-${i + 1}\\.png$`));
    const artifact = info.outputPath(`long-report-${i + 1}.png`);
    await file.saveAs(artifact);
    const png = sharp(await readFile(artifact));
    expect(await png.metadata()).toMatchObject({ format: 'png', width: 1800 });
    expect((await png.stats()).channels[0].stdev).toBeGreaterThan(1);
    const lines = await page.evaluate(() => (window as unknown as { betaPngLines: string[] }).betaPngLines);
    expect(lines[0]).toBe('My Pharmacy｜營業成果');
    expect(lines.at(-1)).toBe(`第 ${i + 1}／${count} 頁`);
    expect(lines.length).toBeGreaterThan(2);
    drawn.push(...lines.slice(1, -1));
  }
  expect(drawn.join('')).toBe(expected.join(''));
  expect(requests.every(({ method, url, body }) =>
    method === 'GET' && body === null && !decodeURIComponent(url).includes('私密驗收姓名'),
  )).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(768);
});

test('Beta: every physical C-05 near-view slot can pick its stocked item without changing the shelf', async ({ page }) => {
  const pharmacy = {
    ...teacher.edition.pharmacy,
    racks: [{ rackId: 'RX-03', placements: Array.from({ length: 10 }, (_, slotIndex) => ({
      slotIndex, medicineId: second.id, selectable: true,
    })) }],
  } as const;
  await teacherResource(page, {
    edition: { ...teacher.edition, pharmacy, cases: [rx] },
    schedule: { kind: 'fixed', caseIds: [rx.id] },
    review: { taxonomyVersion: taxonomy.taxonomyVersion, approvedCaseIds: [rx.id] },
  });
  await enterTeacher(page, 'Fixture Slot Check');
  await shelf(page, 'RX-03');
  for (let slot = 0; slot < 10; slot++) {
    await select3DSlot(page, slot);
    await expect(page.getByRole('list', { name: '已選品項' })).toContainText(second.genericName);
    await page.getByRole('button', { name: '移除 ' + second.genericName }).click();
    await expect(page.getByText('尚未選藥。')).toBeVisible();
  }
  await select3DSlot(page, 9);
  await submit(page);
  await expect(page.getByText('處方三欄完全符合。')).toBeVisible();
  await expect(page.getByRole('button', { name: /選取 Abstract Beta/ })).toHaveCount(10);
  await expect(page.getByRole('button', { name: /第 10 格/ })).toBeDisabled();
});
