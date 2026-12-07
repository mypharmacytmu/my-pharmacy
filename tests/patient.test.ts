import { expect, test } from 'vitest';
import { c05Plan, c05Racks, c05Room } from '../src/c05';
import { patientRoute } from '../src/operation/patient';
import { validateDialogue } from '../src/operation/dialogue';

test('C-05 patient follows the central aisle with clearance from furniture and racks', () => {
  const { x, entry, desk } = patientRoute;
  const radius = 0.3;
  expect(x - radius).toBeGreaterThan(c05Plan.entrance[0]);
  expect(x + radius).toBeLessThan(c05Plan.entrance[1]);
  expect(entry).toBeLessThanOrEqual(c05Room.depth);
  expect(desk).toBeGreaterThan(c05Plan.counter[0][3]);
  for (const [west, north, east, south] of [...c05Plan.counter, c05Plan.table, ...c05Racks.map(({ bounds }) => bounds)]) {
    const intersects = x + radius >= west && x - radius <= east && desk - radius <= south && entry + radius >= north;
    expect(intersects).toBe(false);
  }
});

test('versioned presentation supports dialogue and brand without accepting malformed entries', () => {
  const data = { schemaVersion: 1, personalSourceVersion: 'practice', teacherVersion: 'edition',
    cases: { sample: { name: '病患', speech: '想請藥師幫忙。' } }, teacherBrands: { drug: '商品名' } };
  expect(validateDialogue(data)).toMatchObject({ cases: data.cases, teacherBrands: data.teacherBrands });
  expect(() => validateDialogue({ ...data, schemaVersion: 3 })).toThrow();
  expect(() => validateDialogue({ ...data, cases: { sample: { name: '病患', speech: '' } } })).toThrow();
});

test('published personal cases distinguish partial stock, missing RX and incomplete mapping', async () => {
  const { planPersonalResource } = await import('../src/operation/data');
  const { readFileSync } = await import('node:fs');
  const data = JSON.parse(readFileSync('public/simulation/personal.json', 'utf8'));
  const stock = (id: string) => data.source.medicines.find((medicine: { id: string }) => medicine.id === id);
  const partial = { layout: 'c05' as const, catalog: [stock('N02BE01')], racks: [
    { id: 'OTC-01' as const, name: '', items: { 0: 'N02BE01' } },
  ] };
  const plan = planPersonalResource(partial, data);
  expect(plan.status).toBe('ready');
  if (plan.status !== 'ready') throw new Error('Expected a ready personal practice plan');
  expect(Object.fromEntries(plan.cases.map(({ question, feasibility }) => [question.id, feasibility.status])))
    .toEqual({ OTC_DEMO_01: 'unsolvable', RX_DEMO_01: 'unsolvable' });
  expect(plan.diagnostics).toEqual([]);
  const incomplete = planPersonalResource(partial, { ...data, bindings: [] });
  expect(incomplete.diagnostics).toMatchObject([{ caseId: 'OTC_DEMO_01', medicineIds: ['N02BE01'] }]);
});
