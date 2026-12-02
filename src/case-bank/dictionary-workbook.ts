import { strToU8, zipSync } from 'fflate';
import { dictionaryChanges, dictionaryKinds, validateDictionary, type Dictionary, type Term } from './model';
import type { Sheet } from './workbook';

const names = ['01_適應症', '02_藥理分類', '03_版本說明'];
const columns = ['ID', '中文名稱', '狀態'];
const xml = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[<>&"']/g,
  (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]!);

export function writeWorkbook(names: readonly string[], book: readonly (readonly string[][])[]) {
  const sheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
  const schema = 'http://schemas.openxmlformats.org/';
  const rel = schema + 'officeDocument/2006/relationships';
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${schema}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${sheetType}"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${schema}package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${schema}spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${names.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${schema}package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  for (const [index, rows] of book.entries()) {
    files[`xl/worksheets/sheet${index + 1}.xml`] = `<worksheet xmlns="${schema}spreadsheetml/2006/main"><cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="48" customWidth="1"/><col min="3" max="6" width="18" customWidth="1"/></cols><sheetData>${rows.map((row, i) =>
      `<row r="${i + 1}">${row.map((cell, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)])));
}

export function dictionaryWorkbook(dictionary: Dictionary, baseVersion: string, state: string, template = false) {
  const book = [
    ...dictionaryKinds.map((kind) => [columns, ...(template ? [] : dictionary[kind].map(({ id, label, status }) => [id, label, status]))]),
    [['欄位', '內容'], ['原始正式版本', baseVersion], ['資料版本', dictionary.version], ['資料狀態', state],
      ['格式', 'ID 使用英數、底線或連字號。狀態填 active 或 deprecated。空白模板可提供增量。保留原始版本。']],
  ];
  return writeWorkbook(names, book);
}

export function inspectDictionaryWorkbook(sheets: Sheet[], official: Dictionary, editing: Dictionary, registry: ReadonlyMap<string, Dictionary>) {
  const issues: string[] = [];
  if (sheets.length !== names.length || names.some((name, index) => sheets[index]?.sheet !== name))
    issues.push('工作表名稱或順序不符，請使用字典 Excel 模板。');
  const source = sheets[2]?.data.find((row) => row[0] === '原始正式版本')?.[1];
  const original = typeof source === 'string' ? registry.get(source) : undefined;
  if (!original) issues.push('未找到可驗證的原始正式字典版本，請重新下載正式字典。');
  if (original && original.version !== official.version) issues.push('工作簿基於過時字典 ' + original.version + '，目前正式版為 ' + official.version + '。請下載最新版後重整。');
  const imported: [Term[], Term[]] = [[], []];
  for (const [index, sheet] of sheets.slice(0, 2).entries()) {
    if (columns.some((column, i) => sheet.data[0]?.[i] !== column)) issues.push(sheet.sheet + ' 第 1 列的表頭不符。');
    const ids = new Set<string>();
    const labels = new Set<string>();
    for (const [i, row] of sheet.data.slice(1).entries()) {
      if (row.every((cell) => cell == null || cell === '')) continue;
      const where = sheet.sheet + ' 第 ' + (i + 2) + ' 列：';
      const [id, label, status] = row;
      if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) {
        issues.push(where + 'ID 格式不合法。'); continue;
      }
      if (ids.has(id.toLowerCase())) issues.push(where + '重複 ID ' + id);
      ids.add(id.toLowerCase());
      if (typeof label !== 'string' || !label.trim()) { issues.push(where + '名稱不得空白。'); continue; }
      const canonical = label.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
      if (labels.has(canonical)) issues.push(where + '重複名稱 ' + label);
      labels.add(canonical);
      if (status !== 'active' && status !== 'deprecated') { issues.push(where + '狀態只允許 active 或 deprecated。'); continue; }
      imported[index].push({ id, label: label.trim(), status });
    }
  }
  const merged = (current: Term[], rows: Term[]) => [...new Map([...current, ...rows].map((term) => [term.id, term])).values()];
  const next = { ...editing, indications: merged(editing.indications, imported[0]), drugClasses: merged(editing.drugClasses, imported[1]) };
  try { validateDictionary(next); } catch (error) { issues.push((error as Error).message); }
  const conflicts = dictionaryKinds.flatMap((kind, i) => imported[i].flatMap((row) => {
    const now = official[kind].find(({ id }) => id === row.id);
    const old = original?.[kind].find(({ id }) => id === row.id);
    return original?.version !== official.version && JSON.stringify(old) !== JSON.stringify(now) ? [row.id] : [];
  }));
  return { issues, next, changes: dictionaryChanges(official, next), conflicts,
    sinceSource: original ? dictionaryChanges(original, official) : undefined,
    status: sheets[2]?.data.find((row) => row[0] === '資料狀態')?.[1] };
}
