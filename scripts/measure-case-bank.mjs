import { readFile, readdir } from 'node:fs/promises';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { chromium } from 'playwright';

const base = process.env.PHARMACY_MEASURE_URL ?? 'http://127.0.0.1:4175/my-pharmacy/';
const browser = await chromium.launch({
  executablePath: process.env.PHARMACY_CHROMIUM,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const distribution = JSON.parse(await readFile('public/simulation/versions/demo-teacher-v1.json', 'utf8'));
const dictionary = JSON.parse(await readFile('public/simulation/taxonomies/case-bank-taxonomy-v1.json', 'utf8'));

async function student() {
  const session = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const page = await session.newPage();
    const start = performance.now();
    await page.goto(base);
    await page.locator('.cover img').evaluate((element) => element.decode());
    const elapsed = Math.round(performance.now() - start);
    const sizes = await page.evaluate(() => {
      const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
      return entries.reduce((total, entry) => ({
        transferBytes: total.transferBytes + entry.transferSize,
        encodedBytes: total.encodedBytes + entry.encodedBodySize,
        decodedBytes: total.decodedBytes + entry.decodedBodySize,
      }), { transferBytes: 0, encodedBytes: 0, decodedBytes: 0 });
    });
    const sceneStart = performance.now();
    await page.getByRole('button', { name: '進入我的藥局' }).click();
    await page.locator('canvas[data-scene-ready=true]').waitFor();
    const sceneMs = Math.round(performance.now() - sceneStart);
    await page.getByRole('button', { name: '返回首頁' }).click();
    await page.getByRole('button', { name: '教師指定藥局' }).click();
    await page.getByLabel('教師代碼').fill('DEMO31');
    const teacherStart = performance.now();
    await page.getByRole('button', { name: '載入教師藥局' }).click();
    await page.getByLabel('學生姓名').waitFor();
    return { ...sizes, homepageMs: elapsed, sceneMs, demo31Ms: Math.round(performance.now() - teacherStart) };
  } finally { await session.close(); }
}

async function administrativeHeap(count) {
  const session = await browser.newContext();
  try {
    const page = await session.newPage();
    await page.goto(base + 'admin/');
    const now = new Date().toISOString();
    const revisions = Array.from({ length: count }, (_, index) => {
      const id = 'PERF_' + index;
      return {
        caseId: id, revisionId: 'synthetic-v1', question: { ...distribution.edition.cases[0], id, title: '效能測試資料 ' + index },
        taxonomyVersion: dictionary.version, stage: 'draft', status: 'active', review: 'DEMO', createdAt: now, updatedAt: now,
      };
    });
    await page.evaluate(async (bank) => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('my-pharmacy-case-bank-v1', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('drafts');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('drafts', 'readwrite');
        tx.objectStore('drafts').put(bank, 'bank');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, { schemaVersion: 1, updatedAt: now, revisions, assessments: [], medicines: [], brands: {} });
    const start = performance.now();
    await page.getByRole('link', { name: '案例題庫管理' }).click();
    await page.getByText('共 ' + (count + 2) + ' 筆案例', { exact: false }).waitFor();
    const elapsed = Math.round(performance.now() - start);
    const searchStart = performance.now();
    await page.getByLabel('搜尋 ID 或標題').fill('PERF_' + (count - 1));
    await page.getByText('共 1 筆案例', { exact: false }).waitFor();
    const searchMs = Math.round(performance.now() - searchStart);
    const devtools = await session.newCDPSession(page);
    await devtools.send('Performance.enable');
    await devtools.send('HeapProfiler.collectGarbage');
    const { metrics } = await devtools.send('Performance.getMetrics');
    return { cases: count, dataBytes: Buffer.byteLength(JSON.stringify(revisions)), renderMs: elapsed, searchMs, jsHeapBytes: metrics.find(({ name }) => name === 'JSHeapUsedSize')?.value };
  } finally { await session.close(); }
}

async function coldTeacherGroup(count) {
  const contexts = [];
  const elapsed = [];
  const failures = [];
  const start = performance.now();
  try {
    // Isolate each learner's storage and cache. This workload measures static entry and loading a code.
    await Promise.all(Array.from({ length: count }, async () => {
      try {
        const context = await browser.newContext();
        contexts.push(context);
        const page = await context.newPage();
        page.setDefaultTimeout(30000);
        await page.goto(base, { timeout: 30000, waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: '教師指定藥局' }).click();
        await page.getByLabel('教師代碼').fill('DEMO31');
        await page.getByRole('button', { name: '載入教師藥局' }).click();
        await page.getByLabel('學生姓名').waitFor();
        elapsed.push(Math.round(performance.now() - start));
      } catch (error) { failures.push(error.name); }
    }));
    elapsed.sort((a, b) => a - b);
    return { count, completed: elapsed.length, failures, p50Ms: elapsed[Math.floor(elapsed.length * .5)],
      p95Ms: elapsed[Math.floor(elapsed.length * .95)], totalMs: Math.round(performance.now() - start) };
  } finally { await Promise.all(contexts.map((context) => context.close())); }
}

try {
  if (process.env.PHARMACY_MEASURE_GROUPS) {
    for (const value of process.env.PHARMACY_MEASURE_GROUPS.split(',')) console.log(JSON.stringify(await coldTeacherGroup(Number(value))));
  } else {
  const single = await student();
  const simultaneous = await Promise.all(Array.from({ length: 3 }, () => student()));
  const admin = [];
  for (const count of [100, 500, 1000]) admin.push(await administrativeHeap(count));
  const bundles = [];
  for (const name of (await readdir('dist/assets')).filter((name) => /^(game|style|admin|browser|dialogue)-.*\.(js|css)$/.test(name))) {
    const bytes = await readFile('dist/assets/' + name);
    bundles.push({ name, raw: bytes.length, gzip: gzipSync(bytes).length, brotli: brotliCompressSync(bytes).length });
  }
  console.log(JSON.stringify({ single, simultaneous, admin, bundles }, null, 2));
  }
} finally { await browser.close(); }
