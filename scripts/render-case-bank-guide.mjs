import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const directory = 'public/';
let html = await readFile(directory + 'CASE_BANK_GUIDE.html', 'utf8');
for (const [target, path] of html.matchAll(/src="(case-bank-guide\/[^"]+\.png)"/g)) {
  html = html.replace(target, 'src="data:image/png;base64,' + (await readFile(directory + path)).toString('base64') + '"');
}
html = html.replace('href="./admin/"', 'href="https://mypharmacytmu.github.io/my-pharmacy/admin/"')
  .replace('href="./admin/#dictionary"', 'href="https://mypharmacytmu.github.io/my-pharmacy/admin/#dictionary"')
  .replace('href="./"', 'href="https://mypharmacytmu.github.io/my-pharmacy/"')
  .replaceAll('href="templates/', 'href="https://mypharmacytmu.github.io/my-pharmacy/templates/');
const browser = await chromium.launch({ executablePath: process.env.PHARMACY_CHROMIUM });
try {
  const page = await browser.newPage();
  await page.setContent(html);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (image) => image.decode()));
  });
  await page.pdf({ path: directory + 'CASE_BANK_GUIDE.pdf', printBackground: true, preferCSSPageSize: true, tagged: true });
} finally { await browser.close(); }
