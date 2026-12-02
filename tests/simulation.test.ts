import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  aggregateScores, availableInventory, calculateQuestionScore, calculateSpeedScore,
  checkSafety, elapsedSeconds, evaluateFeasibility, scoreAnswer,
} from '../src/simulation/engine';
import type {
  MedicineReference, OtcCase, PharmacySnapshot, PrescriptionCase,
  ScoredQuestion, ScoringResult, SimulationEdition,
} from '../src/simulation/model';
import { validateSimulationEdition, validateSimulationIndex, validateTeacherEdition } from '../src/simulation/validation';
import { validateIndex } from '../src/teaching';

const makeMedicine = (id: string, indicationIds?: readonly string[]): MedicineReference => ({
  id, genericName: 'Fixture ' + id, strength: '7 units', dosageFormId: 'tablet',
  indicationIds, drugClassId: 'class-a', pregnancyStatus: 'allowed',
});
const x = makeMedicine('x', ['a']);
const y = makeMedicine('y', ['b']);
const z = makeMedicine('z', ['other']);
const w = makeMedicine('w', ['a']);
const rx = makeMedicine('rx');
const common = {
  id: 'case-a', title: 'Fixture', prompt: 'Fixture question', explanation: 'Fixture explanation',
  targetSeconds: 60, allowPersonalPractice: true,
};
const otc: OtcCase = {
  ...common, kind: 'otc', requiredIndicationIds: ['a', 'b'],
  allergyDrugClassIds: [], pregnancy: 'no', maxDistinctMedicines: 3,
};
const prescription: PrescriptionCase = { ...common, id: 'case-rx', kind: 'prescription', answerMedicineId: 'rx' };

function snapshot(
  medicines: readonly MedicineReference[], ids = medicines.map(({ id }) => id),
  source: PharmacySnapshot['source'] = 'personal',
): PharmacySnapshot {
  return {
    source, layoutVersion: 'c05', medicines,
    racks: [{ rackId: 'OTC-01', placements: ids.map((medicineId, slotIndex) => ({ medicineId, slotIndex, selectable: true })) }],
  };
}

function edition(pharmacy = snapshot([x, y]), cases: SimulationEdition['cases'] = [otc]): SimulationEdition {
  return {
    schemaVersion: 2, version: 'test-edition', rulesVersion: 'phase2a-1', pharmacy, cases,
    taxonomy: {
      taxonomyVersion: 'fixture-taxonomy',
      indications: ['a', 'b', 'other'].map((id) => ({ id, label: id })),
      drugClasses: ['class-a', 'class-b'].map((id) => ({ id, label: id })),
    },
  };
}

const medicinesAnswer = (...medicineIds: string[]) => ({ kind: 'medicines', medicineIds } as const);
const unavailable = { kind: 'unavailable' } as const;
function scored(result: ScoringResult): ScoredQuestion {
  if (result.status !== 'scored') throw new Error('Unexpected block: ' + result.reason);
  return result;
}

test.each([
  ['T01', ['x', 'y'], 100],
  ['T02', ['x'], 50],
  ['T03', ['x', 'y', 'z'], 90],
] as const)('%s OTC coverage and unrelated-item deduction', (_, ids, expected) => {
  expect(scored(scoreAnswer(otc, snapshot([x, y, z]), medicinesAnswer(...ids), 60)).accuracy).toBe(expected);
});

test('T04 floors accuracy at zero', () => {
  const question = { ...otc, requiredIndicationIds: Array.from({ length: 10 }, (_, i) => 'tag-' + i), maxDistinctMedicines: 10 };
  const items = question.requiredIndicationIds.map((id, i) => makeMedicine('item-' + i, i ? [] : [id]));
  expect(scoreAnswer(question, snapshot(items), medicinesAnswer(...items.map(({ id }) => id)), 60))
    .toMatchObject({ accuracy: 0, detail: { baseAccuracy: 10, redundantMedicines: 9 } });
});

test('T05 tied minimal sets yield identical output for every selection order', () => {
  const stock = snapshot([x, w, y]);
  const orders = ['xwy', 'xyw', 'wxy', 'wyx', 'yxw', 'ywx'];
  const first = scoreAnswer(otc, stock, medicinesAnswer(...orders[0]), 60);
  expect(first).toMatchObject({ accuracy: 90, detail: { minimumMedicines: 2, redundantMedicines: 1 } });
  for (const order of orders) expect(scoreAnswer(otc, stock, medicinesAnswer(...order), 60)).toEqual(first);

  const pair = [makeMedicine('m1', ['a', 'b']), makeMedicine('m2', ['b', 'c'])];
  expect(scoreAnswer({ ...otc, requiredIndicationIds: ['a', 'b', 'c'] }, snapshot(pair), medicinesAnswer('m1', 'm2'), 60))
    .toMatchObject({ accuracy: 100, detail: { minimumMedicines: 2, redundantMedicines: 0 } });
});

test('T05 finds the exact cover when a largest-item greedy choice needs an extra item', () => {
  const items = [
    makeMedicine('large', ['a', 'b', 'c', 'd']),
    makeMedicine('left', ['a', 'b', 'e']),
    makeMedicine('right', ['c', 'd', 'f']),
  ];
  const question = { ...otc, requiredIndicationIds: ['a', 'b', 'c', 'd', 'e', 'f'] };
  expect(evaluateFeasibility({ ...question, maxDistinctMedicines: 2 }, snapshot(items)))
    .toEqual({ status: 'solvable', minimumMedicines: 2 });
  expect(scoreAnswer(question, snapshot(items), medicinesAnswer('large', 'left', 'right'), 60))
    .toMatchObject({ accuracy: 90, detail: { minimumMedicines: 2, redundantMedicines: 1 } });
});

test('coverage supports more than 32 independent tags without enumerating their power set', () => {
  const requiredIndicationIds = Array.from({ length: 40 }, (_, i) => 'tag-' + i);
  const medicines = requiredIndicationIds.map((id) => makeMedicine(id, [id]));
  const stock: PharmacySnapshot = {
    ...snapshot(medicines, []),
    racks: ['OTC-01', 'OTC-02', 'OTC-03', 'OTC-04'].map((rackId, i) => ({
      rackId,
      placements: medicines.slice(i * 10, (i + 1) * 10)
        .map(({ id }, slotIndex) => ({ medicineId: id, slotIndex, selectable: true })),
    })),
  };
  expect(evaluateFeasibility({ ...otc, requiredIndicationIds, maxDistinctMedicines: 40 }, stock))
    .toEqual({ status: 'solvable', minimumMedicines: 40 });
});

test('T06 a matching allergy excludes coverage and the duplicate penalty', () => {
  const question = { ...otc, allergyDrugClassIds: ['class-a'] };
  const stock = snapshot([x, { ...y, drugClassId: 'class-b' }]);
  expect(scoreAnswer(question, stock, medicinesAnswer('x', 'y'), 60)).toMatchObject({
    accuracy: 50, detail: { ineligible: [{ medicineId: 'x', reasons: ['allergy_match'] }], redundantMedicines: 0 },
  });
});

test.each([
  ['allowed', 'eligible', { status: 'scored', accuracy: 100 }],
  ['contraindicated', 'ineligible', { status: 'scored', accuracy: 50 }],
  ['review', 'indeterminate', { status: 'blocked', reason: 'insufficient_data' }],
  ['unknown', 'indeterminate', { status: 'blocked', reason: 'insufficient_data' }],
  [undefined, 'indeterminate', { status: 'blocked', reason: 'insufficient_data' }],
] as const)('T07 pregnancy status %s', (pregnancyStatus, status, result) => {
  const question = { ...otc, pregnancy: 'yes' } as const;
  const medicine = { ...x, pregnancyStatus };
  expect(checkSafety(question, medicine).status).toBe(status);
  expect(scoreAnswer(question, snapshot([medicine, y]), medicinesAnswer('x', 'y'), 60)).toMatchObject(result);
});

test('T08 missing class and unknown pregnancy are not presumed safe', () => {
  expect(checkSafety({ ...otc, allergyDrugClassIds: ['class-b'] }, { ...x, drugClassId: undefined }))
    .toEqual({ status: 'indeterminate', reasons: ['missing_drug_class'] });
  expect(checkSafety({ ...otc, pregnancy: 'unknown' }, { ...x, pregnancyStatus: 'contraindicated' }).status)
    .toBe('indeterminate');
  expect(checkSafety(prescription, { ...x, pregnancyStatus: undefined, drugClassId: undefined }).status).toBe('eligible');
  expect(() => validateSimulationEdition(edition(snapshot([rx]), [{ ...prescription, pregnancy: 'yes' } as PrescriptionCase])))
    .toThrow('$.cases[0].pregnancy');
});

test('T09, T22 and D12 validate distinct submitted items against inventory and the limit', () => {
  const question = { ...otc, maxDistinctMedicines: 1 };
  const stock = snapshot([x, y, z], ['x', 'x', 'y']);
  expect(availableInventory(stock).size).toBe(2);
  expect(scoreAnswer(question, stock, medicinesAnswer('x', 'x', 'y'), 60)).toEqual({ status: 'blocked', reason: 'item_limit' });
  expect(scoreAnswer(question, stock, medicinesAnswer('x', 'x'), 60)).toMatchObject({
    accuracy: 50, detail: { redundantMedicines: 0 },
  });
  expect(scoreAnswer(question, stock, medicinesAnswer(), 60)).toEqual({ status: 'blocked', reason: 'empty_answer' });
  expect(scoreAnswer(question, stock, medicinesAnswer('z'), 60)).toMatchObject({ status: 'blocked', reason: 'not_available' });
});

test('T10 and T11 apply ordinary timing to either no-supply adjudication', () => {
  expect(scoreAnswer(otc, snapshot([x, y]), unavailable, 69))
    .toMatchObject({ accuracy: 0, speedScore: 17, score: 17 });
  expect(scoreAnswer(otc, snapshot([x, y], ['y']), unavailable, 69))
    .toMatchObject({ accuracy: 100, speedScore: 17, score: 97 });
  expect(scoreAnswer(otc, snapshot([x, y], ['y'], 'teacher'), unavailable, 69))
    .toEqual({ status: 'blocked', reason: 'unavailable_not_allowed' });
});

test('T12 applies placement, selectability, safety and distinct limits to full feasibility', () => {
  const shelf = snapshot([x, y]);
  const unavailableShelf: PharmacySnapshot = {
    ...shelf,
    racks: [{ rackId: 'OTC-01', placements: [
      { slotIndex: 0, medicineId: 'x', selectable: false },
      { slotIndex: 1, medicineId: 'y', selectable: true },
    ] }],
  };
  for (const [question, stock] of [
    [otc, snapshot([x, y], ['y'])],
    [otc, unavailableShelf],
    [{ ...otc, maxDistinctMedicines: 1 }, shelf],
    [{ ...otc, allergyDrugClassIds: ['class-a'] }, shelf],
  ] as const) expect(evaluateFeasibility(question, stock)).toEqual({ status: 'unsolvable' });
  expect(scoreAnswer(otc, unavailableShelf, medicinesAnswer('x'), 60)).toMatchObject({ reason: 'not_available' });

  const allergy = { ...otc, allergyDrugClassIds: ['class-b'] };
  const missingClass = { ...x, drugClassId: undefined };
  expect(evaluateFeasibility(allergy, snapshot([missingClass, y])))
    .toEqual({ status: 'indeterminate', medicineIds: ['x'] });
  expect(scoreAnswer(allergy, snapshot([missingClass, y]), unavailable, 60))
    .toMatchObject({ status: 'blocked', reason: 'insufficient_data' });
  expect(evaluateFeasibility(allergy, snapshot([missingClass, w, y])).status).toBe('solvable');
  expect(evaluateFeasibility(allergy, snapshot([missingClass])).status).toBe('unsolvable');
  expect(evaluateFeasibility(otc, snapshot([makeMedicine('unreviewed')])).status).toBe('indeterminate');
});

test.each([
  ['T14', {}, 100],
  ['T15', { genericName: 'Different fixture' }, 0],
  ['T16', { strength: '8 units' }, 0],
  ['T17', { dosageFormId: 'capsule' }, 0],
  ['T18', { genericName: '   fIXTURE RX ', strength: ' 7 Un\tIts  ' }, 100],
  ['T18', { strength: '0.007 kilounits' }, 0],
  ['T18', { genericName: 'Fixture alias' }, 0],
] as const)('%s RX identity %j', (_, changes, accuracy) => {
  const candidate = { ...rx, ...changes, id: 'selected', quantity: 99 };
  const stock = snapshot([rx, candidate], ['selected']);
  expect(scored(scoreAnswer(prescription, stock, medicinesAnswer('selected'), 60)).accuracy).toBe(accuracy);
  expect(evaluateFeasibility(prescription, stock).status).toBe(accuracy ? 'solvable' : 'unsolvable');
});

test('RX target can be defined but not stocked, without treating the answer metadata as inventory', () => {
  const stock = snapshot([rx], []);
  expect(validateSimulationEdition(edition(stock, [prescription])).cases).toHaveLength(1);
  expect(evaluateFeasibility(prescription, stock)).toEqual({ status: 'unsolvable' });
  expect(scoreAnswer(prescription, stock, unavailable, 60)).toMatchObject({ accuracy: 100 });
});

test('T19 and D11 preserve bounds and aggregate without rounding', () => {
  expect([59.9, 60, 69, 120, 125].map((t) => calculateSpeedScore(t, 60))).toEqual([20, 20, 17, 0, 0]);
  expect(calculateQuestionScore(50, 20)).toBe(60);
  expect(elapsedSeconds({ readyAtMs: 1_000, submittedAtMs: 70_000 })).toBe(69);
  expect(() => elapsedSeconds({ readyAtMs: 2, submittedAtMs: 1 })).toThrow(RangeError);
  expect(() => calculateSpeedScore(5, 0)).toThrow(RangeError);
  expect(scoreAnswer(otc, snapshot([x]), medicinesAnswer('x'), NaN)).toMatchObject({ reason: 'invalid_time' });
  const item = scored(scoreAnswer(otc, snapshot([x]), medicinesAnswer('x'), 60.1));
  expect(aggregateScores([item, item])).toMatchObject({
    rawScore: item.score * 2, maximumScore: 200, accuracy: 50, elapsedSeconds: item.elapsedSeconds * 2,
  });
  expect(aggregateScores([])).toMatchObject({ rawScore: 0, percentage: null, accuracy: null });
});

test('T38 both modes have identical complete scoring outputs for matching OTC and RX stock', () => {
  const stock = snapshot([x, w, y, rx]);
  const teacher = { ...stock, source: 'teacher' } as const;
  for (const [question, answer] of [[otc, medicinesAnswer('x', 'w', 'y')], [prescription, medicinesAnswer('rx')]] as const) {
    expect(scoreAnswer(question, teacher, answer, 69)).toEqual(scoreAnswer(question, stock, answer, 69));
  }
});

test.each([
  ['$.schemaVersion', { schemaVersion: 1 }],
  ['$.rulesVersion', { rulesVersion: 'unknown' }],
  ['$.version', { version: '../invalid' }],
  ['$.cases[0].id', { cases: [{ ...otc, id: '' }] }],
  ['$.cases[0].kind', { cases: [{ ...otc, kind: 'other' }] }],
  ['$.cases[0].requiredIndicationIds', { cases: [{ ...otc, requiredIndicationIds: [] }] }],
  ['$.cases[0].requiredIndicationIds[0]', { cases: [{ ...otc, requiredIndicationIds: ['unknown'] }] }],
  ['$.cases[0].targetSeconds', { cases: [{ ...otc, targetSeconds: 0 }] }],
  ['$.cases[0].targetSeconds', { cases: [{ ...otc, targetSeconds: Infinity }] }],
  ['$.cases[0].targetSeconds', { cases: [{ ...otc, targetSeconds: -10 }] }],
  ['$.cases[0].maxDistinctMedicines', { cases: [{ ...otc, maxDistinctMedicines: 1.5 }] }],
  ['$.cases[0].answerMedicineId', { cases: [prescription] }],
  ['$.cases[1].id', { cases: [otc, otc] }],
  ['$.pharmacy.medicines[1].id', { pharmacy: snapshot([x, x]) }],
  ['$.pharmacy.racks[0].placements[0].medicineId', { pharmacy: snapshot([x], ['unknown']) }],
] as const)('T25 validator identifies %s', (path, changes) => {
  expect(() => validateSimulationEdition({ ...edition(), ...changes })).toThrow(expect.objectContaining({ path }));
});

test('T25 v2 references use declared layouts, unique racks and valid slots', () => {
  const valid = edition();
  const rack = valid.pharmacy.racks[0];
  const placement = rack.placements[0];
  const withRacks = (racks: unknown, layoutVersion = 'c05') => ({
    ...valid, pharmacy: { ...valid.pharmacy, layoutVersion, racks },
  });
  expect(validateSimulationEdition(withRacks([{ ...rack, rackId: 'RX-03' }]))).toBeDefined();
  expect(() => validateSimulationEdition(withRacks([{ ...rack, rackId: 'RX-03' }], 'legacy'))).toThrow('$.pharmacy.racks[0].rackId');
  expect(() => validateSimulationEdition(withRacks([rack, rack]))).toThrow('$.pharmacy.racks[1].rackId');
  expect(() => validateSimulationEdition(withRacks([{ ...rack, placements: [placement, placement] }]))).toThrow('$.pharmacy.racks[0].placements[1].slotIndex');
  expect(() => validateSimulationEdition(withRacks([{ ...rack, placements: [{ ...placement, slotIndex: 10 }] }]))).toThrow('$.pharmacy.racks[0].placements[0].slotIndex');
  expect(() => validateSimulationEdition(withRacks([{ ...rack, placements: [{ ...placement, selectable: 'yes' }] }]))).toThrow('$.pharmacy.racks[0].placements[0].selectable');
  expect(validateSimulationEdition(valid, 'versions/test-edition.json')).toBe(valid);
  expect(() => validateSimulationEdition(valid, 'versions/other.json')).toThrow('$.version');
});

test('T24–T25 independent v2 index keeps existing release codes and checks path and collisions', () => {
  const legacy = validateIndex(JSON.parse(readFileSync(new URL('../public/teaching/index.json', import.meta.url), 'utf8')));
  const entry = { active: true, manifest: 'versions/test-edition.json' };
  const index = { schemaVersion: 2, codes: { SIM001: entry } };
  expect(validateSimulationIndex(index, legacy)).toBe(index);
  expect(() => validateIndex(index)).toThrow();
  for (const code of ['AP4444', 'AP5555', 'DAPA22', 'TEST66']) {
    expect(() => validateSimulationIndex({ ...index, codes: { [code]: entry } }, legacy))
      .toThrow(expect.objectContaining({ path: '$.codes.' + code, code: 'code_conflict' }));
  }
  expect(() => validateSimulationIndex({ ...index, codes: { SIM001: { ...entry, manifest: '../secret.json' } } }, legacy))
    .toThrow('$.codes.SIM001.manifest');
});

test('T36 teacher data gate rejects both unknown and impossible cases, even after an earlier solvable case', () => {
  const teacher = snapshot([x, y], ['x', 'y'], 'teacher');
  expect(validateTeacherEdition(edition(teacher))).toBeDefined();
  expect(() => validateTeacherEdition(edition(teacher, [otc, { ...otc, id: 'no-cover', maxDistinctMedicines: 1 }])))
    .toThrow(expect.objectContaining({ path: '$.cases[1]', code: 'unsolvable' }));
  const unknown = snapshot([{ ...x, drugClassId: undefined }, y], ['x', 'y'], 'teacher');
  expect(() => validateTeacherEdition(edition(unknown, [{ ...otc, allergyDrugClassIds: ['class-b'] }])))
    .toThrow(expect.objectContaining({ path: '$.cases[0]', code: 'indeterminate' }));
  const knownSolution = snapshot([x, y, makeMedicine('unreviewed')], undefined, 'teacher');
  expect(() => validateTeacherEdition(edition(knownSolution)))
    .toThrow(expect.objectContaining({ path: '$.cases[0]', code: 'insufficient_data' }));
});

test('T41 repeated evaluation and submission leave deep-frozen stock unchanged in both modes', () => {
  for (const source of ['personal', 'teacher'] as const) {
    const stock = snapshot(
      [x, y].map((medicine) => Object.freeze({ ...medicine, indicationIds: Object.freeze([...medicine.indicationIds!]) })),
      ['x', 'x', 'y'],
      source,
    );
    const before = JSON.stringify(stock);
    for (const rack of stock.racks) {
      rack.placements.forEach(Object.freeze);
      Object.freeze(rack.placements);
      Object.freeze(rack);
    }
    Object.freeze(stock.racks);
    Object.freeze(stock.medicines);
    Object.freeze(stock);

    expect(evaluateFeasibility(otc, stock).status).toBe('solvable');
    expect(scoreAnswer(otc, stock, medicinesAnswer('x'), 60)).toMatchObject({ accuracy: 50 });
    expect(scoreAnswer(otc, stock, medicinesAnswer('x', 'y'), 60)).toMatchObject({ accuracy: 100 });
    expect(JSON.stringify(stock)).toBe(before);
  }
});

function exactSubsetMinimum(items: readonly MedicineReference[], wanted: readonly string[]): number {
  let minimum = Infinity;
  for (let subset = 0; subset < 2 ** items.length; subset++) {
    const labels = new Set<string>();
    let count = 0;
    for (const [index, item] of items.entries()) {
      if ((subset & (1 << index)) === 0) continue;
      count++;
      item.indicationIds?.forEach((label) => labels.add(label));
    }
    if (wanted.every((label) => labels.has(label))) minimum = Math.min(minimum, count);
  }
  return minimum;
}

test('T05 exact-cover oracle agrees on 128 small, densely overlapping catalogues', () => {
  const labels = ['a', 'b', 'c', 'd', 'e', 'f'];
  let state = 0x1357abc;
  for (let sample = 0; sample < 128; sample++) {
    const items = Array.from({ length: 8 }, (_, i) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return makeMedicine('item-' + i, labels.filter((_, index) => (state >>> (26 + index)) & 1));
    });
    const requiredIndicationIds = sample % 2 ? labels : [...labels, 'unavailable-label'];
    const question = { ...otc, requiredIndicationIds, maxDistinctMedicines: items.length };
    const stock = snapshot(items);
    const ids = items.map(({ id }) => id);
    const covered = requiredIndicationIds.filter((label) =>
      items.some(({ indicationIds }) => indicationIds?.includes(label)),
    );
    const minimum = exactSubsetMinimum(items, covered);
    const forward = scoreAnswer(question, stock, medicinesAnswer(...ids), 60);
    expect(forward).toMatchObject({
      accuracy: Math.max(0, (covered.length / requiredIndicationIds.length) * 100 - 10 * (items.length - minimum)),
      detail: { minimumMedicines: minimum, redundantMedicines: items.length - minimum },
    });
    expect(scoreAnswer(question, stock, medicinesAnswer(...ids.reverse()), 60)).toEqual(forward);

    const complete = exactSubsetMinimum(items, requiredIndicationIds);
    for (const limit of [1, 2, 3, Number.MAX_SAFE_INTEGER]) {
      expect(evaluateFeasibility({ ...question, maxDistinctMedicines: limit }, stock))
        .toEqual(complete <= limit
          ? { status: 'solvable', minimumMedicines: complete }
          : { status: 'unsolvable' });
    }
  }
});

test('T05 all six overlapping pair covers have an exact, unattributed tie when coverage is partial', () => {
  const labels = ['a', 'b', 'c', 'd'];
  const items = labels.flatMap((left, index) =>
    labels.slice(index + 1).map((right) => makeMedicine(left + right, [left, right])),
  );
  const stock = snapshot(items);
  const question = { ...otc, requiredIndicationIds: [...labels, 'missing'], maxDistinctMedicines: items.length };
  const ids = items.map(({ id }) => id);
  const result = scored(scoreAnswer(question, stock, medicinesAnswer(...ids), 60));
  expect(result.accuracy).toBe(40);
  expect(result.detail).toEqual({
    kind: 'otc', covered: labels, missing: ['missing'], ineligible: [],
    baseAccuracy: 80, minimumMedicines: 2, redundantMedicines: 4,
  });
  for (let offset = 0; offset < ids.length; offset++) {
    const rotated = [...ids.slice(offset), ...ids.slice(0, offset)];
    expect(scoreAnswer(question, stock, medicinesAnswer(...rotated), 60)).toEqual(result);
    expect(scoreAnswer(question, stock, medicinesAnswer(...rotated.reverse()), 60)).toEqual(result);
  }
});

test('T12 an 80-slot overlapping ring respects the exact 39/40 limit boundary', () => {
  const requiredIndicationIds = Array.from({ length: 80 }, (_, i) => 'ring-' + i);
  const items = requiredIndicationIds.map((label, i) =>
    makeMedicine('item-' + i, [label, requiredIndicationIds[(i + 1) % requiredIndicationIds.length]]),
  );
  const racks = ['OTC-01', 'OTC-02', 'OTC-03', 'OTC-04', 'OTC-05', 'RX-01', 'RX-02', 'RX-03'].map(
    (rackId, i) => ({
      rackId,
      placements: items.slice(i * 10, (i + 1) * 10)
        .map(({ id }, slotIndex) => ({ medicineId: id, slotIndex, selectable: true })),
    }),
  );
  const stock = { ...snapshot(items, []), racks };
  const question = { ...otc, requiredIndicationIds, maxDistinctMedicines: 40 };
  expect(evaluateFeasibility({ ...question, maxDistinctMedicines: 39 }, stock)).toEqual({ status: 'unsolvable' });
  expect(evaluateFeasibility(question, stock)).toEqual({ status: 'solvable', minimumMedicines: 40 });
  const ids = items.map(({ id }) => id);
  const result = scoreAnswer({ ...question, maxDistinctMedicines: 80 }, stock, medicinesAnswer(...ids), 60);
  expect(result).toMatchObject({ accuracy: 0, detail: { baseAccuracy: 100, minimumMedicines: 40, redundantMedicines: 40 } });
});

test.each([
  ['known solution even with unreviewed coverage', [x, y, makeMedicine('unmapped')], 'solvable'],
  ['unreviewed coverage can change the outcome', [x, makeMedicine('unmapped')], 'indeterminate'],
  ['unreviewed safety can change the outcome', [x, { ...y, drugClassId: undefined }], 'indeterminate'],
  ['unreviewed safety cannot supply the missing tag', [x, { ...w, drugClassId: undefined }], 'unsolvable'],
  ['a confirmed violation dominates missing coverage', [x, { ...makeMedicine('unmapped'), drugClassId: 'class-b' }], 'unsolvable'],
] as const)('D04/D09 feasibility and scoring: %s', (_, items, expected) => {
  const question = { ...otc, allergyDrugClassIds: ['class-b'] };
  const stock = snapshot(items);
  expect(evaluateFeasibility(question, stock).status).toBe(expected);
  const result = scoreAnswer(question, stock, unavailable, 60);
  if (expected === 'indeterminate') {
    expect(result).toMatchObject({ status: 'blocked', reason: 'insufficient_data' });
  } else {
    expect(result).toMatchObject({ status: 'scored', accuracy: expected === 'solvable' ? 0 : 100 });
  }
});

test('D09 teacher publication checks unscorable selectable alternatives even with a confirmed complete answer', () => {
  const unmapped = makeMedicine('unmapped');
  const stock = snapshot([x, y, unmapped], undefined, 'teacher');
  const validAnswer = medicinesAnswer('x', 'y');
  expect(evaluateFeasibility(otc, stock)).toEqual({ status: 'solvable', minimumMedicines: 2 });
  expect(scoreAnswer(otc, stock, validAnswer, 60)).toMatchObject({ accuracy: 100 });
  expect(scoreAnswer(otc, stock, medicinesAnswer('x', 'y', 'unmapped'), 60))
    .toEqual({ status: 'blocked', reason: 'insufficient_data', medicineIds: ['unmapped'] });
  expect(() => validateTeacherEdition(edition(stock)))
    .toThrow(expect.objectContaining({ path: '$.cases[0]', code: 'insufficient_data' }));
  const hiddenStock = {
    ...stock,
    racks: stock.racks.map((rack) => ({
      ...rack,
      placements: rack.placements.map((placement) =>
        placement.medicineId === unmapped.id ? { ...placement, selectable: false } : placement,
      ),
    })),
  };
  expect(validateTeacherEdition(edition(hiddenStock))).toBeDefined();
});

const multipleRx: PrescriptionCase = {
  ...common, kind: 'prescription', id: 'rx-multiple', answerMedicineIds: ['rx', 'x'],
};

test('phase2a-2 RX scores exact sets in any order with three-field aliases', () => {
  const alias = { ...rx, id: 'alias', genericName: ' FIXTURE Rx ', strength: '7Units' };
  const stock = snapshot([rx, x, alias, z]);
  for (const ids of [['alias', 'x'], ['x', 'alias']]) {
    expect(scoreAnswer(multipleRx, stock, medicinesAnswer(...ids), 69)).toMatchObject({
      accuracy: 100, speedScore: 17, score: 97,
      detail: { matchedMedicineIds: ['alias', 'x'], missingMedicineIds: [], extraMedicineIds: [] },
    });
  }
  for (const ids of [['alias'], ['alias', 'x', 'z'], ['alias', 'z'], ['alias', 'x', 'rx']]) {
    expect(scoreAnswer(multipleRx, stock, medicinesAnswer(...ids), 1))
      .toMatchObject({ accuracy: 0, speedScore: 0, score: 0 });
  }
  expect(scoreAnswer(multipleRx, stock, medicinesAnswer('x', 'z'), 1))
    .toMatchObject({ detail: { missingMedicineIds: ['rx'], extraMedicineIds: ['z'] } });
  expect(scoreAnswer(multipleRx, stock, unavailable, 1)).toMatchObject({ score: 0, speedScore: 0 });
  expect(scoreAnswer(prescription, stock, medicinesAnswer('z'), 1))
    .toMatchObject({ accuracy: 0, speedScore: 20, score: 20 });
});

test('equivalent required IDs each consume a different selectable ID', () => {
  const alias = { ...rx, id: 'alias' };
  const question = { ...multipleRx, answerMedicineIds: ['rx', 'alias'] };
  const partial = snapshot([rx, alias], ['rx', 'rx']);
  expect(evaluateFeasibility(question, partial)).toEqual({ status: 'unsolvable', missingMedicineIds: ['alias'] });
  expect(scoreAnswer(question, partial, medicinesAnswer('rx', 'rx'), 1))
    .toMatchObject({ score: 0, detail: { missingMedicineIds: ['alias'] } });
  expect(scoreAnswer(question, snapshot([rx, alias]), medicinesAnswer('alias', 'rx'), 1)).toMatchObject({ score: 100 });
  expect(evaluateFeasibility(question, snapshot([rx], ['rx'])))
    .toEqual({ status: 'indeterminate', medicineIds: ['alias'] });
});

test('versioned RX validation rejects ambiguous, unknown and unavailable answers', () => {
  const stock = snapshot([rx, x], ['rx'], 'teacher');
  const strict = { ...edition(stock, [multipleRx]), rulesVersion: 'phase2a-2' } as const;
  expect(() => validateTeacherEdition(strict)).toThrow(expect.objectContaining({
    caseId: multipleRx.id, medicineIds: ['x'], code: 'unsolvable',
  }));
  for (const [fields, code] of [
    [{ answerMedicineId: 'rx' }, 'ambiguous_answer'],
    [{ answerMedicineIds: ['rx', 'rx'] }, 'duplicate'],
    [{ answerMedicineIds: [] }, 'type'],
    [{ answerMedicineIds: ['unknown'] }, 'reference'],
    [{ addedField: true }, 'unknown_field'],
  ] as const) {
    expect(() => validateSimulationEdition({ ...strict, cases: [{ ...multipleRx, ...fields }] }))
      .toThrow(expect.objectContaining({ code }));
  }
  expect(() => validateSimulationEdition({ ...strict, rulesVersion: 'phase2a-1' })).toThrow('answerMedicineIds');
  expect(() => validateSimulationEdition({ ...strict, cases: [prescription] })).toThrow('answerMedicineId');
});
