import { expect, test } from 'vitest';
import type { Game, Medicine } from '../src/model';
import { availableInventory, scoreAnswer } from '../src/simulation/engine';
import type { OtcCase, PrescriptionCase, StudentAnswer } from '../src/simulation/model';
import {
  createPersonalSnapshot, planPersonalPractice, type PersonalCaseSource,
  type PersonalMedicineMappings, type PersonalPracticeConfig, type PersonalPracticePlan,
} from '../src/simulation/personal-practice';
import {
  createPersonalSession, transitionPersonalSession, unavailableNotice,
  type PersonalSession,
} from '../src/simulation/personal-session';
import { validateTeacherPublication } from '../src/simulation/teacher-publication';
import { planPublishedAssessment } from '../src/operation/data';

const studentA: Medicine = {
  id: 'student-a', genericName: 'Fixture A', strength: '2 units', dosageFormId: 'tablet',
  indication: 'tag-a', category: 'class-safe', brand: 'Fixture brand',
};
const studentB: Medicine = { ...studentA, id: 'student-b', genericName: 'Fixture B' };
const danger: Medicine = { ...studentA, id: 'student-danger', genericName: 'Fixture Danger' };
const base = { title: 'Fixture', prompt: 'Fixture', explanation: 'Fixture', targetSeconds: 60, allowPersonalPractice: true };
const otc: OtcCase = {
  ...base, id: 'otc-1', kind: 'otc', pregnancy: 'no', maxDistinctMedicines: 2,
  requiredIndicationIds: ['tag-a', 'tag-b'], allergyDrugClassIds: ['class-block'],
};
const rx: PrescriptionCase = {
  ...base, id: 'rx-1', kind: 'prescription', answerMedicineId: 'reviewed-b',
};
const source: PersonalCaseSource = {
  schemaVersion: 2, version: 'case-source-1', rulesVersion: 'phase2a-1',
  taxonomy: {
    taxonomyVersion: 'taxonomy-1',
    indications: ['tag-a', 'tag-b'].map((id) => ({ id, label: id })),
    drugClasses: ['class-safe', 'class-block'].map((id) => ({ id, label: id })),
  },
  medicines: [
    { id: 'reviewed-a', genericName: studentA.genericName, strength: studentA.strength, dosageFormId: 'tablet', indicationIds: ['tag-a'], drugClassId: 'class-safe' },
    { id: 'reviewed-b', genericName: studentB.genericName, strength: studentB.strength, dosageFormId: 'tablet', indicationIds: ['tag-b'], drugClassId: 'class-safe' },
    { id: 'reviewed-danger', genericName: danger.genericName, strength: danger.strength, dosageFormId: 'tablet', indicationIds: ['tag-b'], drugClassId: 'class-block' },
  ],
  cases: [otc, rx, { ...otc, id: 'closed', allowPersonalPractice: false }, { ...otc, id: 'unlisted' }],
};
const config: PersonalPracticeConfig = {
  version: 'practice-1', sourceVersion: source.version, taxonomyVersion: source.taxonomy.taxonomyVersion,
  approvedCaseIds: ['otc-1', 'rx-1'], targetCounts: { otc: 1, prescription: 1 },
};
const emptyMappings: PersonalMedicineMappings = {
  sourceVersion: config.sourceVersion, taxonomyVersion: config.taxonomyVersion, bindings: [],
};
const mappings: PersonalMedicineMappings = {
  ...emptyMappings,
  bindings: [{ medicineId: studentA.id, teachingMedicineId: 'reviewed-a' }, { medicineId: studentB.id, teachingMedicineId: 'reviewed-b' }],
};
const stocked: Game = {
  layout: 'c05', catalog: [studentA, studentB],
  racks: [
    { id: 'OTC-01', name: '', items: { 2: studentA.id } },
    { id: 'RX-03', name: '', items: { 9: studentB.id } },
  ],
};
const noStock: Game = { catalog: [], racks: [] };
const unavailable = { kind: 'unavailable' } as const;
const selected = (...medicineIds: string[]): StudentAnswer => ({ kind: 'medicines', medicineIds });

function ready(plan: PersonalPracticePlan) {
  if (plan.status !== 'ready') throw new Error('Expected a playable practice plan');
  return plan;
}
function draft(session: PersonalSession, caseId: string, answer: StudentAnswer) {
  return transitionPersonalSession(session, { type: 'draft', caseId, answer }).session;
}

test('T27 snapshots active layout placements, filters the legacy-hidden rack and deduplicates stock', () => {
  const game: Game = {
    ...stocked,
    racks: [...stocked.racks, { id: 'OTC-02', name: '', items: { 0: studentA.id } }],
  };
  const copied = createPersonalSnapshot(game, source, mappings).snapshot;
  expect(copied.layoutVersion).toBe('c05');
  expect(copied.racks).toContainEqual({
    rackId: 'RX-03', placements: [{ slotIndex: 9, medicineId: studentB.id, selectable: true }],
  });
  expect([...availableInventory(copied).keys()]).toEqual([studentA.id, studentB.id]);
  expect(copied.racks.flatMap(({ placements }) => placements)).toHaveLength(3);
  const legacy = createPersonalSnapshot({ ...game, layout: 'legacy' }, source, mappings).snapshot;
  expect(legacy.racks.map(({ rackId }) => rackId)).toEqual(['OTC-01', 'OTC-02']);
  expect([...availableInventory(legacy).keys()]).toEqual([studentA.id]);
});

test('shelf placements receive the verified image from the medicine_id reference', () => {
  const pictured = { ...source, medicines: source.medicines.map((medicine) => medicine.id === 'reviewed-a'
    ? { ...medicine, image: 'https://lh3.googleusercontent.com/d/verified-a' } : medicine) };
  const snapshot = createPersonalSnapshot(stocked, pictured, mappings).snapshot;
  expect(snapshot.medicines.find(({ id }) => id === studentA.id)?.image).toBe('https://lh3.googleusercontent.com/d/verified-a');
  expect(snapshot.racks.find(({ rackId }) => rackId === 'OTC-01')?.placements[0]?.medicineId).toBe(studentA.id);
  const idMatched = { ...source, medicines: [...source.medicines, {
    id: studentB.id, genericName: studentB.genericName, strength: studentB.strength, dosageFormId: 'tablet',
    image: 'https://lh3.googleusercontent.com/d/id-matched',
  }] };
  expect(createPersonalSnapshot(stocked, idMatched, emptyMappings).snapshot.medicines.find(({ id }) => id === studentB.id)?.image)
    .toBe('https://lh3.googleusercontent.com/d/id-matched');
});

test('T27 an empty pharmacy and a catalogue with nothing shelved both have zero available items', () => {
  for (const game of [noStock, { ...stocked, racks: [] }]) {
    const plan = ready(planPersonalPractice(game, source, config, emptyMappings));
    expect(availableInventory(plan.snapshot).size).toBe(0);
    expect(plan.cases.map(({ feasibility }) => feasibility.status)).toEqual(['unsolvable', 'unsolvable']);
  }
});

test('T27 prior snapshot stays fixed while the next session sees changed stock and not revised source arrays', () => {
  const game = structuredClone(stocked);
  const requirements = [...otc.requiredIndicationIds];
  const mappingLabels = ['tag-a'];
  const content = {
    ...source,
    cases: [{ ...otc, requiredIndicationIds: requirements }, ...source.cases.slice(1)],
    medicines: [{ ...source.medicines[0], indicationIds: mappingLabels }, ...source.medicines.slice(1)],
  };
  const first = ready(planPersonalPractice(game, content, config, mappings));
  delete game.racks[1].items[9];
  expect(first.cases[0].feasibility.status).toBe('solvable');
  expect([...availableInventory(first.snapshot).keys()]).toContain(studentB.id);
  const second = ready(planPersonalPractice(game, content, config, mappings));
  expect(second.cases[0].feasibility.status).toBe('unsolvable');

  requirements.push('future');
  mappingLabels.push('future');
  expect(first.cases[0].question).toMatchObject({ requiredIndicationIds: ['tag-a', 'tag-b'] });
  expect(availableInventory(first.snapshot).get(studentA.id)?.indicationIds).toEqual(['tag-a']);
});

test('T28 uses only the pinned, explicitly approved case list in its stable order', () => {
  const plan = ready(planPersonalPractice(stocked, source, { ...config, approvedCaseIds: ['rx-1', 'otc-1'] }, mappings));
  expect(plan).toMatchObject({ practiceVersion: 'practice-1', sourceVersion: 'case-source-1', taxonomyVersion: 'taxonomy-1' });
  expect(plan.cases.map(({ question }) => question.id)).toEqual(['rx-1', 'otc-1']);
  expect(plan.cases[0].sourceAnswerMedicineId).toBe(rx.answerMedicineId);
});

test.each([
  [{ approvedCaseIds: ['closed'] }, '$.practice.approvedCaseIds[0]'],
  [{ approvedCaseIds: ['not-in-source'] }, '$.practice.approvedCaseIds[0]'],
  [{ approvedCaseIds: ['otc-1', 'otc-1'] }, '$.practice.approvedCaseIds[1]'],
  [{ sourceVersion: 'wrong' }, '$.practice.sourceVersion'],
  [{ taxonomyVersion: 'wrong' }, '$.practice.taxonomyVersion'],
  [{ targetCounts: { otc: 1.5, prescription: 1 } }, '$.practice.targetCounts.otc'],
] as const)('T28 rejects invalid practice config %j', (change, path) => {
  expect(() => planPersonalPractice(noStock, source, { ...config, ...change }, emptyMappings))
    .toThrow(expect.objectContaining({ path }));
});

test('T33 explicit mappings reject stale identity and unknown mappings, and never infer from free text', () => {
  const unbound = createPersonalSnapshot(stocked, source, emptyMappings).snapshot;
  const medicine = availableInventory(unbound).get(studentA.id);
  expect(medicine?.indicationIds).toBeUndefined();
  expect(medicine?.drugClassId).toBeUndefined();

  const edited = structuredClone(stocked);
  edited.catalog[0].strength = '3 units';
  expect(() => createPersonalSnapshot(edited, source, mappings))
    .toThrow(expect.objectContaining({ path: '$.mappings.bindings[0]', code: 'identity_mismatch' }));
  expect(() => createPersonalSnapshot(stocked, source, {
    ...mappings, bindings: [{ medicineId: studentA.id, teachingMedicineId: 'unreviewed' }],
  })).toThrow(expect.objectContaining({ path: '$.mappings.bindings[0].teachingMedicineId' }));
  expect(() => planPersonalPractice(stocked, {
    ...source, medicines: [{ ...source.medicines[0], indicationIds: ['unapproved-tag'] }, ...source.medicines.slice(1)],
  }, config, mappings)).toThrow(expect.objectContaining({ path: '$.pharmacy.medicines[0].indicationIds[0]' }));
});

test('T33 corrupt active placement is a data error, not a stock shortage', () => {
  const game = structuredClone(stocked);
  game.racks[0].items[2] = 'missing';
  expect(() => createPersonalSnapshot(game, source, mappings))
    .toThrow(expect.objectContaining({ path: '$.game.racks[0].items.2', code: 'reference' }));
});

test('T13/T32 retains naturally unanswerable cases and reduces each quota without borrowing from another type', () => {
  const shortage = ready(planPersonalPractice(noStock, source, {
    ...config, targetCounts: { otc: 3, prescription: 2 },
  }, emptyMappings));
  expect(shortage.actual).toEqual({ otc: 1, prescription: 1 });
  expect(shortage.shortfalls).toEqual([
    { kind: 'otc', missing: 2, reason: 'insufficient_eligible_cases' },
    { kind: 'prescription', missing: 1, reason: 'insufficient_eligible_cases' },
  ]);
  const noBorrowing = ready(planPersonalPractice(noStock, source, {
    ...config, approvedCaseIds: ['otc-1', 'rx-1', 'unlisted'], targetCounts: { otc: 1, prescription: 2 },
  }, emptyMappings));
  expect(noBorrowing.actual).toEqual({ otc: 1, prescription: 1 });
  expect(noBorrowing.cases.map(({ question }) => question.id)).toEqual(['otc-1', 'rx-1']);
});

test('T33 insufficient data is reported separately and never added as a natural no-supply case', () => {
  const plan = planPersonalPractice(stocked, source, {
    ...config, targetCounts: { otc: 2, prescription: 0 },
  }, emptyMappings);
  expect(plan).toMatchObject({
    status: 'cannot_start', reason: 'no_eligible_cases', actual: { otc: 0, prescription: 0 },
    diagnostics: [{ caseId: 'otc-1', reason: 'feasibility_indeterminate', medicineIds: ['student-a', 'student-b'] }],
    shortfalls: [
      { kind: 'otc', missing: 1, reason: 'insufficient_scoring_data' },
      { kind: 'otc', missing: 1, reason: 'insufficient_eligible_cases' },
    ],
  });
});

test('T33 even a known solution cannot open a question with an unscorable selectable alternative', () => {
  const extra: Medicine = { ...studentA, id: 'unknown-choice', genericName: 'Fixture Unknown' };
  const game: Game = {
    ...stocked, catalog: [...stocked.catalog, extra],
    racks: [...stocked.racks, { id: 'OTC-02', name: '', items: { 0: extra.id } }],
  };
  const plan = planPersonalPractice(game, source, config, mappings);
  expect(plan).toMatchObject({
    status: 'ready', actual: { otc: 0, prescription: 1 },
    diagnostics: [{ caseId: otc.id, reason: 'unscorable_medicines', medicineIds: [extra.id] }],
  });
});

test('T29/T30 no-supply uses the shared score and ordinary elapsed time in known stock states', () => {
  for (const [game, bindings, accuracy] of [[noStock, emptyMappings, 100], [stocked, mappings, 0]] as const) {
    const plan = ready(planPersonalPractice(game, source, config, bindings));
    const session = draft(createPersonalSession(plan), otc.id, unavailable);
    const result = transitionPersonalSession(session, { type: 'submit', caseId: otc.id, elapsedSeconds: 69 });
    expect(result.session.attempts[0].feedback.scoring).toMatchObject({
      accuracy, speedScore: 17, score: accuracy * .8 + 17,
    });
  }
});

test('T23/T31 draft clicks, empty submissions and duplicate events never inflate the no-supply notice counter', () => {
  const cases = Array.from({ length: 4 }, (_, i) => ({ ...otc, id: 'notice-case-' + i }));
  const plan = ready(planPersonalPractice(noStock, { ...source, cases }, {
    ...config, approvedCaseIds: cases.map(({ id }) => id), targetCounts: { otc: 4, prescription: 0 },
  }, emptyMappings));
  let session = createPersonalSession(plan);
  const invalid = transitionPersonalSession(session, { type: 'submit', caseId: cases[0].id, elapsedSeconds: 60 });
  expect(invalid).toMatchObject({ status: 'blocked', result: { reason: 'empty_answer' } });
  expect(invalid.session).toBe(session);
  for (const [index, { id }] of cases.entries()) {
    const event = { type: 'submit', caseId: id, elapsedSeconds: 60 } as const;
    session = draft(draft(session, id, unavailable), id, unavailable);
    expect(session.unavailableSubmissions).toBe(index);
    const submission = transitionPersonalSession(session, event);
    expect(submission.status).toBe('updated');
    session = submission.session;
    expect(session.unavailableSubmissions).toBe(index + 1);
    expect(session.attempts[index].feedback.scoring.score).toBe(100);
    expect(session.attempts[index].notice).toBe(index >= 2 ? unavailableNotice : undefined);
    expect(transitionPersonalSession(session, event)).toEqual({ status: 'ignored', reason: 'already_submitted', session });
    session = transitionPersonalSession(session, { type: 'next', caseId: id }).session;
    expect(transitionPersonalSession(session, event).status).toBe('ignored');
  }
  expect(session.attempts).toHaveLength(4);
});

test('T39 distinguishes a partial student answer from solvable stock and returns safety, coverage and scores', () => {
  const game: Game = {
    ...stocked, catalog: [...stocked.catalog, danger],
    racks: [...stocked.racks, { id: 'OTC-02', name: '', items: { 1: danger.id } }],
  };
  const plan = ready(planPersonalPractice(game, source, config, {
    ...mappings, bindings: [...mappings.bindings, { medicineId: danger.id, teachingMedicineId: 'reviewed-danger' }],
  }));
  const session = draft(createPersonalSession(plan), otc.id, selected(studentA.id, danger.id));
  const attempt = transitionPersonalSession(session, { type: 'submit', caseId: otc.id, elapsedSeconds: 60 }).session.attempts[0];
  expect(attempt.feedback).toMatchObject({
    scoring: { accuracy: 50, speedScore: 20, score: 60 },
    supply: { status: 'solvable' },
    learning: {
      requiredIndicationIds: ['tag-a', 'tag-b'], coveredIndicationIds: ['tag-a'],
      missingIndicationIds: ['tag-b'], safetyViolations: [{ medicineId: danger.id, reasons: ['allergy_match'] }],
      redundantMedicines: 0, reasons: ['coverage_gap', 'safety_violation'],
    },
  });
});

test('T38/T41 planning and submission preserve stock and agree with teacher-mode scoring for valid choices', () => {
  const game = structuredClone(stocked);
  const before = structuredClone(game);
  const plan = ready(planPersonalPractice(game, source, config, mappings));
  const answer = selected(studentA.id, studentB.id);
  const session = draft(createPersonalSession(plan), otc.id, answer);
  const attempt = transitionPersonalSession(session, { type: 'submit', caseId: otc.id, elapsedSeconds: 69 }).session.attempts[0];
  expect(attempt.feedback.scoring).toEqual(scoreAnswer(
    plan.cases[0].question, { ...plan.snapshot, source: 'teacher' }, answer, 69,
  ));
  expect(game).toEqual(before);
  expect([...availableInventory(plan.snapshot).keys()]).toEqual([studentA.id, studentB.id]);
});

test('RX detached answer reference remains unselectable even when its generated ID collides with a student ID', () => {
  const collision = { ...studentB, id: 'practice-target-reviewed-b' };
  const game: Game = { catalog: [collision], racks: [{ id: 'OTC-01', name: '', items: { 0: collision.id } }] };
  const plan = ready(planPersonalPractice(game, source, {
    ...config, approvedCaseIds: ['rx-1'], targetCounts: { otc: 0, prescription: 1 },
  }, emptyMappings));
  const { question } = plan.cases[0];
  expect(question).toMatchObject({ answerMedicineId: 'practice-target-reviewed-b-1' });
  expect([...availableInventory(plan.snapshot).keys()]).toEqual([collision.id]);
  expect(scoreAnswer(question, plan.snapshot, selected(collision.id), 60)).toMatchObject({ accuracy: 100 });
  expect(scoreAnswer(question, plan.snapshot, selected('practice-target-reviewed-b-1'), 60)).toMatchObject({ reason: 'not_available' });
});

test('personal RX binds every required medicine and distinguishes complete stock from a shortage', () => {
  const question: PrescriptionCase = {
    ...base, id: rx.id, kind: 'prescription', answerMedicineIds: ['reviewed-a', 'reviewed-b'],
  };
  const strictSource = { ...source, rulesVersion: 'phase2a-2', cases: [question] } as const;
  const settings = { ...config, approvedCaseIds: [rx.id], targetCounts: { otc: 0, prescription: 1 } };
  const full = ready(planPersonalPractice(stocked, strictSource, settings, mappings));
  const partial = ready(planPersonalPractice({ ...stocked, racks: [stocked.racks[0]] }, strictSource, settings, mappings));
  expect(full.cases[0].feasibility).toEqual({ status: 'solvable', minimumMedicines: 2 });
  expect(partial.cases[0].feasibility.status).toBe('unsolvable');
  expect(scoreAnswer(full.cases[0].question, full.snapshot, selected(studentA.id, studentB.id), 1))
    .toMatchObject({ score: 100 });
  expect(scoreAnswer(partial.cases[0].question, partial.snapshot, unavailable, 1))
    .toMatchObject({ score: 100 });
});

test('automatic eligible IDs draw at most four OTC and two RX without repetition and report shortages', () => {
  const cases = [
    ...Array.from({ length: 5 }, (_, index) => ({ ...otc, id: `pool-otc-${index}` })),
    ...Array.from({ length: 3 }, (_, index) => {
      const { answerMedicineId, ...rest } = rx;
      return { ...rest, id: `pool-rx-${index}`, answerMedicineIds: [answerMedicineId] };
    }),
  ];
  const pool = { ...source, rulesVersion: 'phase2a-2' as const, cases };
  const full = ready(planPersonalPractice(noStock, pool, {
    version: 'practice-auto', sourceVersion: pool.version, taxonomyVersion: pool.taxonomy.taxonomyVersion,
    eligibleCaseIds: cases.map(({ id }) => id),
  }, emptyMappings, () => 0));
  expect(full.actual).toEqual({ otc: 4, prescription: 2 });
  expect(new Set(full.cases.map(({ question }) => question.id)).size).toBe(6);
  expect(full.cases.filter(({ question }) => question.kind === 'otc')).toHaveLength(4);
  expect(full.cases.filter(({ question }) => question.kind === 'prescription')).toHaveLength(2);

  const shortCases = cases.slice(0, 2).concat(cases.slice(5, 6));
  const short = ready(planPersonalPractice(noStock, { ...pool, cases: shortCases }, {
    version: 'practice-short', sourceVersion: pool.version, taxonomyVersion: pool.taxonomy.taxonomyVersion,
    eligibleCaseIds: shortCases.map(({ id }) => id),
  }, emptyMappings, () => 0));
  expect(short.actual).toEqual({ otc: 2, prescription: 1 });
  expect(short.shortfalls).toEqual([
    { kind: 'otc', missing: 2, reason: 'insufficient_eligible_cases' },
    { kind: 'prescription', missing: 1, reason: 'insufficient_eligible_cases' },
  ]);
});

test('published assessment cases run in the student pharmacy without copying teacher racks or requiring personal-practice opt-in', () => {
  const cases = [{ ...otc, allowPersonalPractice: false }, { ...rx, allowPersonalPractice: false }];
  const publication = validateTeacherPublication({
    edition: {
      schemaVersion: 2, version: 'assessment-v1', rulesVersion: 'phase2a-1', taxonomy: source.taxonomy, cases,
      pharmacy: {
        source: 'teacher', layoutVersion: 'c05', medicines: source.medicines,
        racks: [{ rackId: 'OTC-04', placements: [
          { slotIndex: 0, medicineId: 'reviewed-a', selectable: true },
          { slotIndex: 1, medicineId: 'reviewed-b', selectable: true },
        ] }],
      },
    },
    schedule: { kind: 'fixed', caseIds: cases.map(({ id }) => id) },
    review: { taxonomyVersion: source.taxonomy.taxonomyVersion, approvedCaseIds: cases.map(({ id }) => id) },
  });
  const plan = ready(planPublishedAssessment(stocked, publication, cases.map(({ id }) => id)));
  expect(plan.cases.map(({ question }) => question.id)).toEqual(cases.map(({ id }) => id));
  expect(plan.snapshot.source).toBe('personal');
  expect(plan.snapshot.racks.map(({ rackId }) => rackId)).toEqual(stocked.racks.map(({ id }) => id));
  expect(plan.snapshot.racks.map(({ rackId }) => rackId)).not.toContain('OTC-04');
  expect([...availableInventory(plan.snapshot).keys()]).toEqual([studentA.id, studentB.id]);
});
