import { expect, test } from 'vitest';
import { publishedDialogueForCase } from '../src/case-bank/catalog';

test('published case history retains the dialogue attached to its assessment version', () => {
  const rows = [
    { version_id: 'old', case_id: 'OTC_DEMO_02', patient_name: '舊稱呼', speech: '舊對話' },
    { version_id: 'v2', case_id: 'OTC_DEMO_02', patient_name: '陳媽媽', speech: '後天要搭船去澎湖玩，怕暈想買暈船藥' },
  ];

  expect(publishedDialogueForCase(rows, 'v2', 'OTC_DEMO_02')).toEqual({
    name: '陳媽媽', speech: '後天要搭船去澎湖玩，怕暈想買暈船藥',
  });
  expect(publishedDialogueForCase(rows, 'v2', 'RX_DEMO_01')).toBeUndefined();
});
