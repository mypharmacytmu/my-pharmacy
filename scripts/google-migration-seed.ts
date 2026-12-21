import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { validateDialogue } from '../src/operation/dialogue';
import { validateTeacherPublication } from '../src/simulation/teacher-publication';
import { validateSimulationIndex } from '../src/simulation/validation';
import { validateIndex, validatePack } from '../src/teaching';

const root = resolve(import.meta.dirname, '..');
const output = process.argv[2] ? resolve(process.argv[2]) : undefined;
if (!output) throw new Error('Usage: npm run google:migration-seed -- <output.json>');
const read = (path: string) => JSON.parse(readFileSync(join(root, 'public', path), 'utf8')) as unknown;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const rows: Record<string, unknown[][]> = {
  publication_index: [], assessment_versions: [], assessment_cases: [], assessment_dialogues: [], assessment_medicines: [],
  assessment_slots: [], assessment_taxonomy: [], teaching_versions: [], teaching_medicines: [],
};

const teaching = validateIndex(read('teaching/index.json'));
for (const [code, entry] of Object.entries(teaching.codes)) {
  const pack = validatePack(read('teaching/' + entry.manifest), entry.manifest);
  const sha256 = digest(pack);
  rows.publication_index.push(['teaching', code, entry.active, pack.version, '', sha256]);
  rows.teaching_versions.push([pack.version, pack.title, '', sha256]);
  pack.medicines.forEach((medicine, position) => rows.teaching_medicines.push([pack.version, position, medicine.genericName,
    medicine.strength, medicine.dosageFormId, medicine.brand ?? '', medicine.category ?? '', medicine.indication ?? '',
    medicine.classification ?? '', medicine.template ?? '', medicine.image ? `teaching/${medicine.image}` : '',
    medicine.crop ? JSON.stringify(medicine.crop) : '', medicine.palette ? JSON.stringify(medicine.palette) : '']));
}

const simulation = validateSimulationIndex(read('simulation/index.json'), teaching);
for (const [code, entry] of Object.entries(simulation.codes)) {
  const publication = validateTeacherPublication(read('simulation/' + entry.manifest), entry.manifest);
  const version = publication.edition.version; const sha256 = digest(publication);
  let metadata: { name?: string; revisions?: { caseId: string; revisionId: string; updatedAt?: string }[] } = {};
  try { metadata = read(`simulation/case-bank/${version}.json`) as typeof metadata; } catch { /* legacy release before case metadata */ }
  const revisions = new Map((metadata.revisions ?? []).map((revision) => [revision.caseId, revision]));
  rows.publication_index.push(['assessment', code, entry.active, version, '', sha256]);
  rows.assessment_versions.push([version, metadata.name ?? code, publication.edition.rulesVersion, publication.schedule.kind,
    publication.schedule.kind === 'pool' ? JSON.stringify(publication.schedule.counts) : '{}', publication.edition.taxonomy.taxonomyVersion, version, '', sha256]);
  publication.edition.cases.forEach((question, position) => {
    const { id, kind, title, prompt, explanation, targetSeconds, allowPersonalPractice, ...answer } = question;
    rows.assessment_cases.push([version, position, id, revisions.get(id)?.revisionId ?? '', kind, title, prompt, explanation, targetSeconds, allowPersonalPractice, JSON.stringify(answer)]);
  });
  let dialogue: ReturnType<typeof validateDialogue> | undefined;
  try {
    const candidate = validateDialogue(read(`simulation/dialogue/teacher/${version}.json`));
    if (candidate.teacherVersion === version) dialogue = candidate;
  } catch { /* a legacy version may intentionally use the fallback dialogue */ }
  publication.edition.pharmacy.medicines.forEach((medicine) => rows.assessment_medicines.push([version, medicine.id, medicine.genericName,
    medicine.strength, medicine.dosageFormId, medicine.drugClassId ?? '', JSON.stringify(medicine.indicationIds ?? []), medicine.pregnancyStatus ?? '', dialogue?.teacherBrands[medicine.id] ?? '', '']));
  publication.edition.pharmacy.racks.forEach((rack) => rack.placements.forEach((slot) => rows.assessment_slots.push([version, rack.rackId, slot.slotIndex, slot.medicineId, slot.selectable])));
  publication.edition.taxonomy.indications.forEach((term) => rows.assessment_taxonomy.push([version, 'indication', term.id, term.label]));
  publication.edition.taxonomy.drugClasses.forEach((term) => rows.assessment_taxonomy.push([version, 'drug_class', term.id, term.label]));
  if (dialogue) Object.entries(dialogue.cases).forEach(([caseId, item]) => rows.assessment_dialogues.push([version, caseId, item.name, item.speech]));
}

const archive: Record<string, unknown> = {};
for (const folder of ['teaching', 'simulation']) {
  const base = join(root, 'public', folder);
  const visit = (directory: string) => readdirSync(directory).forEach((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) visit(path);
    else if (name.endsWith('.json')) archive[relative(join(root, 'public'), path).replaceAll('\\', '/')] = JSON.parse(readFileSync(path, 'utf8'));
  });
  visit(base);
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify({ schemaVersion: 1, createdAt: new Date().toISOString(), publicRows: rows, legacyArchive: archive }, null, 2) + '\n');
console.log(`Prepared ${rows.publication_index.length} immutable codes in ${output}`);
