import { expect, test } from 'vitest';
import { c05Positions } from '../src/c05';
import { blankBank, type SlotDesign } from '../src/case-bank/model';
import { inspectSlotDesignWorkbook } from '../src/case-bank/placements';
import { prepareSlotDesign } from '../src/google/slot-design-publication';
import type { Sheet } from '../src/case-bank/workbook';

const bank = { ...blankBank, medicines: [{ id: 'A10BA02', genericName: 'Metformin', strength: '500 mg', dosageFormId: 'tablet' }] };
const rackId = c05Positions[0].id;
const design: SlotDesign = { code: 'DEMO32', updatedAt: '', racks: [{ rackId,
  placements: [{ slotIndex: 0, medicineId: 'A10BA02', selectable: true }] }] };

test('slot designs are keyed by a six-character assessment code and include only referenced registered medicines', async () => {
  const prepared = await prepareSlotDesign(design, bank);
  expect(prepared).toMatchObject({ code: 'DEMO32', medicines: [{ id: 'A10BA02' }], racks: design.racks });
  expect(prepared.versionId).toMatch(/^slots-demo32-[a-f0-9]{16}$/);
  await expect(prepareSlotDesign({ ...design, code: 'DEMO-32' }, bank)).rejects.toThrow('6 位英數字');
  await expect(prepareSlotDesign({ ...design, racks: [{ rackId, placements: [] }] }, bank)).rejects.toThrow('至少設定一個');
  await expect(prepareSlotDesign({ ...design, racks: [{ rackId, placements: [{ slotIndex: 0, medicineId: 'MISSING', selectable: true }] }] }, bank))
    .rejects.toThrow('找不到藥品 ID：MISSING');
});

test('Excel slot import validates the code, medicine ID, duplicate positions, and full replacement data', () => {
  const sheet: Sheet = { sheet: '01_組卷格位', data: [
    ['組卷編號', '藥架', '格位', '藥品 ID', '學生可選取'],
    ['DEMO32', rackId, 1, 'A10BA02', '是'],
  ] };
  const instructions: Sheet = { sheet: '02_填寫說明', data: [['項目', '格式']] };
  expect(inspectSlotDesignWorkbook([sheet, instructions], 'DEMO32', bank)).toMatchObject({
    issues: [], code: 'DEMO32', racks: [{ rackId, placements: [{ slotIndex: 0, medicineId: 'A10BA02', selectable: true }] }],
  });
  const duplicate: Sheet = { ...sheet, data: [...sheet.data, ['DEMO32', rackId, 1, 'A10BA02', '否']] };
  expect(inspectSlotDesignWorkbook([duplicate, instructions], 'DEMO32', bank).issues.join(' ')).toContain('重複');
  const wrongCode: Sheet = { ...sheet, data: [sheet.data[0], ['RX0001', rackId, 1, 'A10BA02', '是']] };
  expect(inspectSlotDesignWorkbook([wrongCode, instructions], 'DEMO32', bank).issues.join(' ')).toContain('代碼不符');
});
