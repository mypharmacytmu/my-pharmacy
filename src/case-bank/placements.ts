import { c05Positions } from '../c05';
import { slots } from '../model';
import { assessmentIds, type Assessment, type Bank } from './model';
import type { Sheet } from './workbook';
import { writeWorkbook } from './dictionary-workbook';

const title = '01_藥局格位';
const headers = ['教師代碼', '教師版本名稱', '藥架', '格位', '藥品 ID', '學生可選取'];
const racks = new Set<string>(c05Positions.map(({ id }) => id));

export function placementWorkbook(assessment?: Assessment) {
  const rows = assessment?.racks.flatMap(({ rackId, placements }) => placements.map((item) =>
    [assessment.code, assessment.version, rackId, String(item.slotIndex + 1), item.medicineId, item.selectable ? '是' : '否'])) ?? [];
  return writeWorkbook([title, '02_填寫說明'], [
    [headers, ...rows],
    [['項目', '格式'], ['藥架', [...racks].join('、')], ['格位', '1 至 ' + slots.length],
      ['學生可選取', '是或否'], ['填寫範例', 'AB1234 | assessment-sample | RX-01 | 1 | MED001 | 是'],
      ['藥品 ID', '使用題庫的共用藥品 ID'], ['評量', '代碼與版本須和正在編輯的評量一致。']],
  ]);
}

export function inspectPlacements(sheets: Sheet[], assessment: Assessment, bank: Bank, mode: 'replace' | 'append') {
  const { code, version } = assessmentIds(assessment);
  const issues: string[] = [];
  if (sheets[0]?.sheet !== title || headers.some((header, i) => sheets[0]?.data[0]?.[i] !== header))
    return { issues: ['工作表或欄位標題不符，請使用格位模板。'], added: 0, replaced: 0, removed: 0 };
  const former = new Map(assessment.racks.flatMap((rack) => rack.placements.map((item) => [rack.rackId + '/' + item.slotIndex, item] as const)));
  const next = new Map<string, Assessment['racks'][number]['placements'][number]>();
  const ids = new Set(bank.medicines.map(({ id }) => id));
  for (const [i, row] of sheets[0].data.slice(1).entries()) {
    if (row.every((cell) => cell == null || cell === '')) continue;
    const [rowCode, rowVersion, rack, slot, medicine, selectable] = row;
    const issue = (reason: string) => issues.push(`第 ${i + 2} 列：${reason}`);
    if (rowCode !== code || rowVersion !== version) issue('教師代碼或版本不符。');
    if (typeof rack !== 'string' || !racks.has(rack)) { issue('藥架不存在。'); continue; }
    const slotNumber = typeof slot === 'number' || typeof slot === 'string' && /^\d+$/.test(slot) ? Number(slot) : NaN;
    if (!Number.isSafeInteger(slotNumber) || slotNumber < 1 || slotNumber > slots.length) { issue('格位不合法。'); continue; }
    if (typeof medicine !== 'string' || !ids.has(medicine)) { issue('找不到共用藥品 ID：' + medicine); continue; }
    if (selectable !== '是' && selectable !== '否') issue('學生可選取請填是或否。');
    const key = rack + '/' + (slotNumber - 1);
    if (next.has(key) || mode === 'append' && former.has(key)) issue('格位重複或已占用：' + rack + ' 第 ' + slotNumber + ' 格。');
    next.set(key, { slotIndex: slotNumber - 1, medicineId: medicine, selectable: selectable === '是' });
  }
  if (!next.size) issues.push('工作簿未包含任何格位。');
  const added = [...next.keys()].filter((key) => !former.has(key)).length;
  const replaced = [...next].filter(([key, item]) => former.has(key) && JSON.stringify(item) !== JSON.stringify(former.get(key))).length;
  const removed = mode === 'replace' ? [...former.keys()].filter((key) => !next.has(key)).length : 0;
  const all = mode === 'replace' ? next : new Map([...former, ...next]);
  return { issues, added, replaced, removed, racks: issues.length ? undefined : c05Positions.flatMap(({ id }) => {
    const placements = [...all].filter(([key]) => key.startsWith(id + '/')).map(([, item]) => item);
    return placements.length ? [{ rackId: id, placements }] : [];
  }) };
}
