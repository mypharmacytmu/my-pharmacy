import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const manual = resolve('docs/manual');
const filename = 'My_Pharmacy_v25_教師操作手冊';
const source = join(manual, filename + '.md');
const temporary = await mkdtemp(join(tmpdir(), 'my-pharmacy-manual-'));
const css = `
@page { size: A4; margin: 14mm 16mm 15mm; }
body { max-width: none; margin: 0; padding: 0; color: #20352d; font: 10pt/1.52 "Noto Sans CJK TC", sans-serif; }
header#title-block-header { border-top: 7mm solid #226047; padding: 20mm 0 12mm; margin: 0 0 8mm; }
h1 { font-size: 21pt; color: #184f39; margin: 0 0 6mm; }
h1:not(.title) { break-before: page; }
h1.title { font-size: 28pt; }
h2 { font-size: 14pt; color: #184f39; margin: 5mm 0 2mm; break-after: avoid-page; }
.subtitle { font-size: 15pt; }
p, ol, ul { margin: 0 0 3mm; }
li { margin: 0 0 1.7mm; }
figure { margin: 3mm auto; break-inside: avoid; page-break-inside: avoid; }
figure img { display: block; width: 100% !important; max-height: 103mm; object-fit: contain; object-position: center; }
figcaption { margin-top: 2mm; font-size: 9pt; text-align: center; color: #354941; }
table { display: table; width: 100%; margin: 4mm 0; border-collapse: collapse; table-layout: fixed; font-size: 9pt; }
thead { display: table-header-group; background: #e8f2eb; }
td, th { border: 1px solid #c5d8cd; padding: 1.15mm 2mm; overflow-wrap: anywhere; vertical-align: top; }
tr { break-inside: avoid; }
a { color: #145d42; overflow-wrap: anywhere; }
pre { white-space: pre-wrap; background: #edf4ef; padding: 3mm; break-inside: avoid; }
code { font-size: 8.7pt; }
`;
let browser;
try {
  const header = join(temporary, 'print.html');
  await writeFile(header, '<style>' + css + '</style>');
  const html = join(temporary, 'manual.html');
  const filter = join(temporary, 'links.lua');
  await writeFile(filter, `
local base = "https://github.com/mypharmacytmu/my-pharmacy/blob/feat/v25-production-integration/docs/"
function Link(link)
  local target = link.target
  if target:sub(1, 7) == "../v25/" then
    link.target = base .. target:sub(4)
  elseif target == "SCREENSHOT_INDEX.md" then
    link.target = base .. "manual/" .. target
  end
  return link
end
`);
  const common = [source, '--resource-path=' + manual, '--lua-filter=' + filter];
  const reference = join(temporary, 'reference.docx');
  await writeFile(reference, execFileSync('pandoc', ['--print-default-data-file=reference.docx']));
  execFileSync('python3', ['-c', `
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt
import sys

doc = Document(sys.argv[1])
section = doc.sections[0]
section.page_width, section.page_height = Mm(210), Mm(297)
section.top_margin, section.bottom_margin = Mm(18), Mm(16)
section.left_margin = section.right_margin = Mm(18)
normal = doc.styles["Normal"]
normal.font.size = Pt(10.5)
for style in doc.styles:
    if style.style_id in {"Normal", "Title", "Subtitle", "Heading1", "Heading2", "ImageCaption", "Caption"}:
        run = style.element.get_or_add_rPr()
        run.get_or_add_rFonts().set(qn("w:eastAsia"), "Microsoft JhengHei")
    if style.style_id == "Heading1":
        style.paragraph_format.page_break_before = True
footer = section.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.RIGHT
field = OxmlElement("w:fldSimple")
field.set(qn("w:instr"), "PAGE")
footer._p.append(field)
doc.save(sys.argv[1])
`, reference]);
  execFileSync('pandoc', [...common, '--reference-doc=' + reference,
    '-o', join(manual, filename + '.docx')], { stdio: 'inherit' });
  execFileSync('pandoc', [...common, '--standalone', '--embed-resources', '--include-in-header=' + header,
    '-o', html], { stdio: 'inherit' });
  browser = await chromium.launch({ executablePath: process.env.PHARMACY_CHROMIUM });
  const page = await browser.newPage();
  await page.setContent(await readFile(html, 'utf8'));
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, image => image.decode()));
  });
  await page.pdf({
    path: join(manual, filename + '.pdf'),
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: '<div style="width:100%;padding:0 16mm;text-align:right;font-size:8pt;color:#55685f"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    tagged: true,
  });
} finally {
  await browser?.close();
  await rm(temporary, { recursive: true, force: true });
}
