import { expect, test } from 'vitest';
import { addDraftMedicine, operationTransition, questionClock, selectableSlot, snapshotScene } from '../src/operation/run';
import { operationReport, reportExplanationText } from '../src/operation/report';
import { scoreAnswer } from '../src/simulation/engine';
import { createPersonalSession } from '../src/simulation/personal-session';
import { validateTeacherPublication } from '../src/simulation/teacher-publication';
import { createTeacherSession } from '../src/simulation/teacher-session';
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
    medicines: [{ id: 'fixture', genericName: 'Fixture', strength: '1 unit', dosageFormId: 'tablet', image: 'https://images.example/fixture.webp' }],
    racks: [{ rackId: 'RX-03', placements: [{ slotIndex: 0, medicineId: 'fixture', selectable: false }] }],
  };
  expect(snapshotScene(stock).racks[0].items[0]).toBe('fixture');
  expect(snapshotScene(stock).catalog[0].image).toBe('https://images.example/fixture.webp');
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

test('Beta: identical raw scoring reaches both session reviews and result summaries at all timing boundaries', () => {
  const taxonomy = { taxonomyVersion: 'fixture', indications: [], drugClasses: [] };
  const question: PrescriptionCase = {
    id: 'fixture', kind: 'prescription', answerMedicineId: 'item', title: 'Fixture', prompt: 'Fixture',
    explanation: 'Fixture', targetSeconds: 60, allowPersonalPractice: true,
  };
  const pharmacy: PharmacySnapshot = {
    source: 'teacher', layoutVersion: 'c05',
    medicines: [{ id: 'item', genericName: 'Fixture', strength: '1 unit', dosageFormId: 'tablet' }],
    racks: [{ rackId: 'RX-03', placements: [{ slotIndex: 0, medicineId: 'item', selectable: true }] }],
  };
  const publication = validateTeacherPublication({
    edition: { schemaVersion: 2, version: 'fixture', rulesVersion: 'phase2a-1', taxonomy, pharmacy, cases: [question] },
    schedule: { kind: 'fixed', caseIds: [question.id] },
    review: { taxonomyVersion: taxonomy.taxonomyVersion, approvedCaseIds: [question.id] },
  });
  const personal = { ...pharmacy, source: 'personal' } as const;
  const answer = { kind: 'medicines', medicineIds: ['item'] } as const;
  const counts = { otc: 0, prescription: 1 };
  for (const elapsedSeconds of [59.9, 60, 60.17, 69, 120, 150]) {
    const engine = scoreAnswer(question, personal, answer, elapsedSeconds);
    if (engine.status !== 'scored') throw new Error('Fixture unexpectedly blocked');
    const teacher = createTeacherSession(publication, 'Fixture', [question.id]);
    const student = createPersonalSession({
      status: 'ready', practiceVersion: 'fixture', sourceVersion: 'fixture', taxonomyVersion: taxonomy.taxonomyVersion,
      snapshot: personal, cases: [{ question, feasibility: { status: 'solvable', minimumMedicines: 1 } }],
      planned: counts, actual: counts, diagnostics: [], shortfalls: [],
    });
    const modes = [
      { mode: 'personal', session: student, scene: snapshotScene(personal), taxonomy },
      { mode: 'teacher', session: teacher, scene: snapshotScene(pharmacy) },
    ] as const;
    for (const mode of modes) {
      const { run: drafted } = operationTransition(mode, { type: 'draft', caseId: question.id, answer });
      const event = { type: 'submit', caseId: question.id, elapsedSeconds } as const;
      const { run } = operationTransition(drafted, event);
      const attempt = run.session.attempts[0];
      const result = 'feedback' in attempt ? attempt.feedback.scoring : attempt.scoring;
      expect(result).toEqual(engine);
      expect(operationTransition(run, event).run).toBe(run);
      expect(operationReport(run).items[0].lines).toContain(
        `準確率 100.0% · 速度分 ${engine.speedScore.toFixed(1)} · 本題總分 ${engine.score.toFixed(1)}`,
      );
      expect(operationReport(run).summary).toContain(
        `總分 ${engine.score.toFixed(1)}／100.0 · 百分制 ${engine.score.toFixed(1)}`,
      );
      const branded = operationReport(run, { item: 'Fixture Brand' });
      expect(branded.score).toBe(operationReport(run).score);
      expect(branded.summary).toEqual(operationReport(run).summary);
      if (run.mode === 'teacher') {
        expect(branded.brandSummary).toBe('選用商品：Fixture Brand');
        expect(branded.items[0].lines[0]).toBe('作答：Fixture Brand（Fixture） · 1 unit');
        expect(reportExplanationText(branded)).toContain('正確處方：Fixture Brand（Fixture）');
      } else expect(branded.brandSummary).toBeUndefined();
    }
  }
});
