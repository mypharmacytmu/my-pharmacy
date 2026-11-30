import { expect, test } from 'vitest';
import { addDraftMedicine, questionClock, selectableSlot, snapshotScene } from '../src/operation/run';
import type { PharmacySnapshot, PrescriptionCase } from '../src/simulation/model';

test('elapsed wall time survives throttling, a forward sleep-sized jump and backward corrections', () => {
  let now = 1_000;
  const clock = questionClock(() => now);
  now += 1_000;
  expect(clock()).toBe(1);
  now += 69_000;
  expect(clock()).toBe(70);
  now -= 6_000;
  expect(clock()).toBe(70);
  now += 6_200;
  expect(clock()).toBe(70.2);
  now = NaN;
  expect(clock()).toBeNaN();
});

test('a new question gets an independent epoch after an arbitrary inter-question delay', () => {
  let now = 0;
  const first = questionClock(() => now);
  now = 6_000;
  expect(first()).toBe(6);
  now = 80_000;
  const next = questionClock(() => now);
  expect(next()).toBe(0);
  now += 500;
  expect(next()).toBe(.5);
});

test('scene keeps nonselectable stock visible and never treats empty slots as answers', () => {
  const stock: PharmacySnapshot = {
    source: 'teacher', layoutVersion: 'c05',
    medicines: [{ id: 'fixture', genericName: 'Fixture', strength: '1 unit', dosageFormId: 'tablet' }],
    racks: [{ rackId: 'RX-03', placements: [{ slotIndex: 0, medicineId: 'fixture', selectable: false }] }],
  };
  expect(snapshotScene(stock).racks[0].items[0]).toBe('fixture');
  expect(selectableSlot(stock, 'RX-03', 0)).toBeUndefined();
  expect(selectableSlot(stock, 'RX-03', 1)).toBeUndefined();
});

test('RX replaces a draft selection without having more than one selected medicine', () => {
  const question: PrescriptionCase = {
    id: 'fixture', kind: 'prescription', answerMedicineId: 'fixture', title: '', prompt: '',
    explanation: '', targetSeconds: 1, allowPersonalPractice: true,
  };
  expect(addDraftMedicine({ kind: 'medicines', medicineIds: ['old'] }, 'new', question))
    .toEqual({ kind: 'medicines', medicineIds: ['new'] });
});
