import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { scoreAnswer } from '../src/simulation/engine';
import type { MedicineReference, OtcCase, PharmacySnapshot, PrescriptionCase, StudentAnswer } from '../src/simulation/model';
import { loadTeacherVersion, type TeacherVersionReader } from '../src/simulation/teacher-loader';
import {
  resolveTeacherSessionCases, selectTeacherSessionCaseIds, teacherScheduleCounts, validateTeacherPublication,
  type TeacherPublication,
} from '../src/simulation/teacher-publication';
import {
  createTeacherSession, currentTeacherCase, summarizeTeacherSession, transitionTeacherSession, type TeacherSession,
} from '../src/simulation/teacher-session';

const make = (id: string, indicationIds: readonly string[]): MedicineReference => ({
  id, genericName: 'Fixture ' + id, strength: '5 units', dosageFormId: 'tablet',
  indicationIds, drugClassId: 'allowed',
});
const first = make('first', ['a']);
const second = make('second', ['b']);
const rxReference = { ...second, id: 'reference-only' };
const shared = { title: 'Fixture', prompt: 'Fixture', explanation: 'Fixture explanation', targetSeconds: 60, allowPersonalPractice: false };
const otc: OtcCase = {
  ...shared, id: 'otc-1', kind: 'otc', requiredIndicationIds: ['a', 'b'],
  allergyDrugClassIds: ['blocked'], pregnancy: 'no', maxDistinctMedicines: 2,
};
const rx: PrescriptionCase = { ...shared, id: 'rx-1', kind: 'prescription', answerMedicineId: rxReference.id };
const caseIds = [otc.id, rx.id];
const manifest = 'versions/teacher-fixture.json';

function pharmacy(
  medicines: readonly MedicineReference[] = [first, second, rxReference],
  stocked = [first.id, second.id],
): PharmacySnapshot {
  return {
    source: 'teacher', layoutVersion: 'c05', medicines,
    racks: [{ rackId: 'RX-03', placements: stocked.map((medicineId, slotIndex) => ({ slotIndex, medicineId, selectable: true })) }],
  };
}
function fixture(stock = pharmacy(), cases: TeacherPublication['edition']['cases'] = [otc, rx]): TeacherPublication {
  return {
    edition: {
      schemaVersion: 2, rulesVersion: 'phase2a-1', version: 'teacher-fixture', pharmacy: stock, cases,
      taxonomy: {
        taxonomyVersion: 'taxonomy-1',
        indications: ['a', 'b'].map((id) => ({ id, label: id })),
        drugClasses: ['allowed', 'blocked'].map((id) => ({ id, label: id })),
      },
    },
    schedule: { kind: 'fixed', caseIds: cases.map(({ id }) => id) },
    review: { taxonomyVersion: 'taxonomy-1', approvedCaseIds: cases.map(({ id }) => id) },
  };
}
const medicines = (...medicineIds: string[]): StudentAnswer => ({ kind: 'medicines', medicineIds });
const v1 = JSON.parse(readFileSync(new URL('../public/teaching/index.json', import.meta.url), 'utf8'));
const v2 = { schemaVersion: 2, codes: { TEACH1: { active: true, manifest } } };
function reader(overrides: Partial<TeacherVersionReader> = {}) {
  return {
    readV1Index: vi.fn(async () => v1),
    readV2Index: vi.fn(async () => v2),
    readManifest: vi.fn(async () => fixture()),
    ...overrides,
  };
}

test('T36 verifies every case and copies and deep-freezes the published data', () => {
  const items = [first.id, second.id];
  const reviewIds = [...caseIds];
  const input = {
    ...fixture(pharmacy(undefined, items)),
    schedule: { kind: 'fixed', caseIds: items.map((_, index) => caseIds[index]) } as const,
    review: { taxonomyVersion: 'taxonomy-1', approvedCaseIds: reviewIds },
  };
  const validated = validateTeacherPublication(input, manifest);
  expect(teacherScheduleCounts(validated)).toEqual({ otc: 1, prescription: 1 });
  expect(Object.isFrozen(validated.edition.pharmacy.racks[0].placements[0])).toBe(true);
  expect(Object.isFrozen(validated.edition.cases[0])).toBe(true);
  expect(Object.isFrozen(validated.schedule.caseIds)).toBe(true);
  expect(Object.isFrozen(validated.review.approvedCaseIds)).toBe(true);
  expect(Reflect.set(validated.edition.pharmacy.racks[0].placements[0], 'selectable', false)).toBe(false);
  reviewIds.pop();
  expect(validated.review.approvedCaseIds).toEqual(caseIds);
  expect(() => validateTeacherPublication(fixture(pharmacy(), [otc, { ...otc, id: 'too-few', maxDistinctMedicines: 1 }])))
    .toThrow(expect.objectContaining({
      path: '$.edition.cases[1]', caseId: 'too-few', code: 'unsolvable', reason: expect.stringContaining('item limit'),
    }));
});

test.each([
  ['known safety violation', { ...second, drugClassId: 'blocked' }, 'unsolvable'],
  ['missing classification', { ...second, drugClassId: undefined }, 'indeterminate'],
] as const)('T36 blocks publication for %s', (_, item, code) => {
  expect(() => validateTeacherPublication(fixture(pharmacy([first, item, rxReference]))))
    .toThrow(expect.objectContaining({
      path: '$.edition.cases[0]', caseId: otc.id, code, reason: expect.any(String),
      ...(code === 'indeterminate' && { medicineIds: [second.id] }),
    }));
});

test('T36 blocks a selectable unscorable alternative even when other stock gives a full answer', () => {
  const unknown = { ...make('untagged', []), indicationIds: undefined };
  const stock = pharmacy([first, second, rxReference, unknown], [first.id, second.id, unknown.id]);
  expect(() => validateTeacherPublication(fixture(stock))).toThrow(expect.objectContaining({
    path: '$.edition.cases[0]', caseId: otc.id, code: 'insufficient_data', medicineIds: [unknown.id],
  }));
  const hidden = {
    ...stock,
    racks: stock.racks.map((rack) => ({
      ...rack, placements: rack.placements.map((p) => ({ ...p, selectable: p.medicineId !== unknown.id })),
    })),
  };
  expect(validateTeacherPublication(fixture(hidden))).toBeDefined();
});

test('T36 a definition-only RX reference is not stocked and nonselectable matching stock is unavailable', () => {
  const stock = pharmacy(undefined, [first.id]);
  for (const snapshot of [stock, {
    ...stock, racks: [{ rackId: 'RX-03', placements: [{ slotIndex: 0, medicineId: second.id, selectable: false }] }],
  }]) {
    expect(() => validateTeacherPublication(fixture(snapshot, [rx]))).toThrow(expect.objectContaining({
      path: '$.edition.cases[0]', caseId: rx.id, code: 'unsolvable', medicineIds: [rxReference.id],
    }));
  }
});

test('T36 RX missing fields or unknown answer produce a concrete schema error', () => {
  expect(() => validateTeacherPublication(fixture(pharmacy(), [{ ...rx, answerMedicineId: 'unknown' }])))
    .toThrow(expect.objectContaining({ path: '$.edition.cases[0].answerMedicineId', caseId: rx.id, code: 'reference' }));
  expect(() => validateTeacherPublication(fixture(pharmacy([first, second, { ...rxReference, strength: '' }]), [rx])))
    .toThrow(expect.objectContaining({
      path: '$.edition.pharmacy.medicines[2].strength', caseId: rx.id, medicineIds: [rxReference.id],
    }));
});

test.each([
  [{ kind: 'fixed', caseIds: [otc.id, otc.id] }, '$.schedule.caseIds[1]', 'duplicate'],
  [{ kind: 'fixed', caseIds: ['unknown'] }, '$.schedule.caseIds[0]', 'reference'],
  [{ kind: 'automatic', caseIds }, '$.schedule.kind', 'schedule_kind'],
  [{ kind: 'pool', caseIds, counts: { otc: -1, prescription: 1 } }, '$.schedule.counts.otc', 'count'],
  [{ kind: 'pool', caseIds, counts: { otc: 1.1, prescription: 1 } }, '$.schedule.counts.otc', 'count'],
  [{ kind: 'pool', caseIds, counts: { otc: 1 } }, '$.schedule.counts.prescription', 'count'],
  [{ kind: 'pool', caseIds, counts: { otc: 2, prescription: 0 } }, '$.schedule.counts.otc', 'insufficient_cases'],
  [{ kind: 'pool', caseIds, counts: { otc: 0, prescription: 0 } }, '$.schedule.counts', 'empty_schedule'],
] as const)('T13 schedule validation rejects %j', (schedule, path, code) => {
  expect(() => validateTeacherPublication({ ...fixture(), schedule })).toThrow(expect.objectContaining({ path, code }));
});

test('T13 neither schedule auto-selects cases; externally resolved sequences obey order or exact quotas', () => {
  const fixed = validateTeacherPublication(fixture());
  expect(resolveTeacherSessionCases(fixed, caseIds).map(({ id }) => id)).toEqual(caseIds);
  expect(() => resolveTeacherSessionCases(fixed, [...caseIds].reverse())).toThrow(expect.objectContaining({ code: 'fixed_case_sequence' }));

  const other = { ...otc, id: 'otc-2' };
  const pool = validateTeacherPublication({
    ...fixture(pharmacy(), [otc, rx, other]),
    schedule: { kind: 'pool', caseIds: [otc.id, rx.id, other.id], counts: { otc: 1, prescription: 1 } },
  });
  expect(teacherScheduleCounts(pool)).toEqual({ otc: 1, prescription: 1 });
  expect(resolveTeacherSessionCases(pool, [rx.id, other.id]).map(({ id }) => id)).toEqual([rx.id, other.id]);
  expect(() => resolveTeacherSessionCases(pool, [otc.id, other.id])).toThrow(expect.objectContaining({ code: 'case_count' }));
  expect(() => resolveTeacherSessionCases(pool, [rx.id, rx.id])).toThrow(expect.objectContaining({ code: 'duplicate' }));
  expect(selectTeacherSessionCaseIds(fixed, () => 0)).toEqual(caseIds);
  const drawn = selectTeacherSessionCaseIds(pool, () => 0);
  expect(drawn).toHaveLength(2);
  expect(new Set(drawn).size).toBe(2);
  expect(resolveTeacherSessionCases(pool, drawn).map(({ id }) => id)).toEqual(drawn);
});

test('T36 review must approve each case and pin the edition taxonomy', () => {
  const publication = fixture();
  expect(() => validateTeacherPublication({ ...publication, review: { ...publication.review, taxonomyVersion: 'different' } }))
    .toThrow(expect.objectContaining({ path: '$.review.taxonomyVersion', code: 'taxonomy_version' }));
  expect(() => validateTeacherPublication({ ...publication, review: { ...publication.review, approvedCaseIds: [otc.id] } }))
    .toThrow(expect.objectContaining({ path: '$.edition.cases[1]', caseId: rx.id, code: 'unapproved_case' }));
});

test('T34 normalizes code, loads only the validated manifest and keeps version metadata', async () => {
  const store = reader();
  const loaded = await loadTeacherVersion('teach1', store);
  expect(store.readManifest).toHaveBeenCalledExactlyOnceWith(manifest, 'TEACH1');
  expect(loaded).toMatchObject({
    status: 'loaded', code: 'TEACH1', manifest,
    publication: { edition: { version: 'teacher-fixture', pharmacy: { source: 'teacher', layoutVersion: 'c05' } } },
  });
});

test.each([
  ['missing1', 'invalid_code', undefined],
  ['OTHER1', 'not_found', undefined],
  ['TEACH1', 'disabled', { schemaVersion: 2, codes: { TEACH1: { active: false, manifest } } }],
] as const)('T34 does not read a manifest for %s', async (code, status, index) => {
  const store = index ? reader({ readV2Index: async () => index }) : reader();
  expect(await loadTeacherVersion(code, store)).toEqual({ status });
  expect(store.readManifest).not.toHaveBeenCalled();
});

test('T24/T25 v1/v2 collisions or unsafe paths fail before reading resources', async () => {
  for (const code of ['AP4444', 'AP5555', 'DAPA22', 'TEST66']) {
    const store = reader({ readV2Index: async () => ({ schemaVersion: 2, codes: { [code]: { active: true, manifest } } }) });
    expect(await loadTeacherVersion(code, store)).toMatchObject({
      status: 'validation_failed', stage: 'v2_index', error: { code: 'code_conflict' },
    });
    expect(store.readManifest).not.toHaveBeenCalled();
  }
  const store = reader({ readV2Index: async () => ({ schemaVersion: 2, codes: { TEACH1: { active: true, manifest: '../invalid' } } }) });
  expect(await loadTeacherVersion('TEACH1', store)).toMatchObject({
    status: 'validation_failed', stage: 'v2_index', error: { path: '$.codes.TEACH1.manifest' },
  });
  expect(store.readManifest).not.toHaveBeenCalled();
});

test('T25 loader distinguishes read failures, schema errors and manifest version mismatches', async () => {
  expect(await loadTeacherVersion('TEACH1', reader({ readV1Index: async () => ({ schemaVersion: 2 }) })))
    .toMatchObject({ status: 'validation_failed', stage: 'v1_index' });
  const cause = new Error('Fixture unavailable');
  expect(await loadTeacherVersion('TEACH1', reader({ readManifest: async () => { throw cause; } })))
    .toEqual({ status: 'load_failed', stage: 'manifest', cause });
  const publication = fixture();
  expect(await loadTeacherVersion('TEACH1', reader({
    readManifest: async () => ({ ...publication, edition: { ...publication.edition, version: 'wrong-version' } }),
  }))).toMatchObject({ status: 'validation_failed', stage: 'manifest', error: { path: '$.edition.version' } });
});

function draft(session: TeacherSession, caseId: string, answer: StudentAnswer) {
  return transitionTeacherSession(session, { type: 'draft', caseId, answer }).session;
}

test('T35/T37 rejects unavailable and keeps student sessions isolated', () => {
  const version = validateTeacherPublication(fixture());
  let a = createTeacherSession(version, 'Fixture A', caseIds);
  const b = createTeacherSession(version, 'Fixture B', caseIds);
  expect(transitionTeacherSession(a, { type: 'draft', caseId: otc.id, answer: { kind: 'unavailable' } }))
    .toEqual({ status: 'blocked', result: { status: 'blocked', reason: 'unavailable_not_allowed' }, session: a });
  expect(transitionTeacherSession(a, { type: 'submit', caseId: otc.id, elapsedSeconds: 30 }))
    .toMatchObject({ status: 'blocked', result: { reason: 'empty_answer' } });
  const ids = [first.id, second.id];
  a = draft(a, otc.id, { kind: 'medicines', medicineIds: ids });
  ids.pop();
  expect(a.draft?.medicineIds).toEqual([first.id, second.id]);
  a = transitionTeacherSession(a, { type: 'submit', caseId: otc.id, elapsedSeconds: 30 }).session;
  expect(a.attempts[0].scoring).toMatchObject({ accuracy: 100, score: 100 });
  expect(b.draft).toBeNull();
  expect(b.attempts).toEqual([]);
  expect(transitionTeacherSession(a, { type: 'submit', caseId: otc.id, elapsedSeconds: 30 }).status).toBe('ignored');
  expect(currentTeacherCase(b)?.id).toBe(otc.id);
});

test('T38/T40/T41 computes common scores, summarizes review and preserves frozen stock and cases', () => {
  const version = validateTeacherPublication(fixture());
  const before = JSON.stringify(version);
  let session = createTeacherSession(version, '  Fixture A  ', caseIds);
  for (const [id, answer, elapsedSeconds] of [
    [otc.id, medicines(first.id, second.id), 69],
    [rx.id, medicines(first.id), 60],
  ] as const) {
    const question = currentTeacherCase(session)!;
    session = draft(session, id, answer);
    session = transitionTeacherSession(session, { type: 'submit', caseId: id, elapsedSeconds }).session;
    expect(session.attempts.at(-1)?.scoring).toEqual(scoreAnswer(
      question, { ...version.edition.pharmacy, source: 'personal' }, answer, elapsedSeconds,
    ));
    session = transitionTeacherSession(session, { type: 'next', caseId: id }).session;
  }
  expect(currentTeacherCase(session)).toBeUndefined();
  expect(summarizeTeacherSession(session)).toMatchObject({
    studentName: 'Fixture A', complete: true, plannedQuestions: 2,
    totals: { rawScore: 117, maximumScore: 200, accuracy: 50, elapsedSeconds: 129 },
    review: [{ question: { id: otc.id }, scoring: { score: 97 } }, { question: { id: rx.id }, scoring: { score: 20 } }],
  });
  expect(JSON.stringify(version)).toBe(before);
});
