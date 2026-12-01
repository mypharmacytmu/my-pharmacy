import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

if (!process.argv[2]) throw new Error('Usage: verify-c05-pages-browser.mjs C05_SOURCE [COMBINED_DIST]');
const source = resolve(process.argv[2]);
const dist = resolve(process.argv[3] ?? 'dist');
const origin = 'http://127.0.0.1:4176';
const home = origin + '/my-pharmacy/';
const preview = home + 'preview/c05/';
const launchOptions = {
  executablePath: process.env.PHARMACY_CHROMIUM,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
};
const server = spawn(process.execPath, [
  'node_modules/vite/bin/vite.js', 'preview', '--outDir', dist, '--host', '127.0.0.1', '--port', '4176', '--strictPort',
], { stdio: 'inherit' });

async function runPinnedTests() {
  const temporary = await mkdtemp(join(source, '.pages-test-'));
  try {
    const config = join(temporary, 'playwright.config.ts');
    await writeFile(config, `
import original from '../playwright.config';
import { defineConfig } from '@playwright/test';
const { webServer, ...config } = original;
export default defineConfig({
  ...config,
  testDir: '../tests',
  testMatch: 'c05.spec.ts',
  use: { ...config.use, baseURL: ${JSON.stringify(preview)} },
});
`);
    const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', config], {
      cwd: source,
      stdio: 'inherit',
    });
    const code = await new Promise((done, fail) => {
      child.once('error', fail);
      child.once('exit', done);
    });
    assert.equal(code, 0, 'Pinned C-05 browser tests failed');
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

let browser;
try {
  let listening = false;
  for (let trial = 0; trial < 60 && server.exitCode === null; trial++) {
    listening = await fetch(home).then((res) => res.ok).catch(() => false);
    if (listening) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.ok(listening, 'Combined site did not start');

  browser = await chromium.launch(launchOptions);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(home);
  await page.locator('.cover img').evaluate((image) => image.decode());
  await page.getByRole('button', { name: '進入我的藥局' }).click();
  await page.locator('.position-list').waitFor();
  assert.equal(await page.locator('.position-list button').count(), 8);

  await page.goto(home + 'admin/');
  await page.getByRole('button', { name: '新增教材藥品' }).click();
  await page.getByLabel('英文學名').fill('Pages Draft Fixture');
  await page.getByLabel('劑量').fill('10 mg');
  await page.getByLabel(/^劑型/).selectOption('tablet');
  await page.getByRole('button', { name: '新增藥品', exact: true }).click();
  await page.getByLabel('主題名稱').fill('Pages isolation draft');
  await page.getByLabel('主題代碼').fill('DRAFT1');
  await page.getByRole('checkbox', { name: /Pages Draft Fixture/ }).check();
  await page.getByRole('button', { name: '儲存主題草稿' }).click();
  await page.getByText('主題草稿已儲存').waitFor();

  const previewPage = await context.newPage();
  await previewPage.addInitScript(() => {
    // Any attempt to open or delete a shared IndexedDB database is observable.
    window.previewIndexedDbCalls = [];
    const factory = IDBFactory.prototype;
    for (const name of ['open', 'deleteDatabase']) {
      Object.defineProperty(factory, name, {
        value: () => {
          window.previewIndexedDbCalls.push(name);
          throw new Error('Preview attempted to access IndexedDB');
        },
      });
    }
  });
  const problems = [];
  previewPage.on('pageerror', (error) => problems.push(error.message));
  previewPage.on('requestfailed', (request) => problems.push(request.url()));
  previewPage.on('response', (response) => {
    if (response.status() >= 400 || !response.url().startsWith(preview))
      problems.push(response.url());
  });
  await previewPage.goto(preview);
  await previewPage.locator('.cover img').evaluate((image) => image.decode());
  await previewPage.goto(preview + '?layout=c05');
  await previewPage.locator('canvas[data-scene-ready=true]').waitFor();
  assert.equal(await previewPage.locator('.position-list button').count(), 8);
  for (const path of ['teaching/index.json', 'viewer-template.html']) {
    assert.ok((await previewPage.request.get(preview + path)).ok(), path);
  }
  assert.deepEqual(problems, []);
  assert.deepEqual(await previewPage.evaluate(() => window.previewIndexedDbCalls), []);
  await page.reload();
  await page.getByRole('button', { name: 'Pages isolation draft', exact: true }).click();
  assert.equal(await page.getByLabel('主題代碼').inputValue(), 'DRAFT1');
  await browser.close();
  browser = undefined;
  console.log('Combined site: formal C-05 home and 8 positions; shared-origin admin draft preserved; C-05 assets isolated.');
  await runPinnedTests();
} finally {
  await browser?.close();
  server.kill();
}
