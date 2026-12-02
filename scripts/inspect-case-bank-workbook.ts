import { readFileSync } from 'node:fs';
import readWorkbook from 'read-excel-file/node';
import { blankBank, validateDictionary } from '../src/case-bank/model';
import { inspectWorkbook } from '../src/case-bank/workbook';

const [file, mode = 'full', dictionaryPath = 'public/simulation/taxonomies/case-bank-taxonomy-v1.json'] = process.argv.slice(2);
if (!file || (mode !== 'full' && mode !== 'incremental')) throw new Error('Usage: inspect-case-bank-workbook.ts FILE [full|incremental] [DICTIONARY]');
const dictionary = validateDictionary(JSON.parse(readFileSync(dictionaryPath, 'utf8')));
const simulation = JSON.parse(readFileSync('public/simulation/index.json', 'utf8')) as { codes: Record<string, { manifest: string }> };
const teaching = JSON.parse(readFileSync('public/teaching/index.json', 'utf8')) as { codes: Record<string, unknown> };
const result = inspectWorkbook(await readWorkbook(file), mode, dictionary, blankBank, {
  publishedCodes: [...Object.keys(simulation.codes), ...Object.keys(teaching.codes)],
  publishedVersions: Object.values(simulation.codes).map(({ manifest }) => manifest.slice('versions/'.length, -'.json'.length)),
});
console.log(JSON.stringify({ cases: result.count, rows: result.previews, issues: result.issues }, null, 2));
if (result.issues.length) process.exitCode = 1;
