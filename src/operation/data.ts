import { validateDialogue } from './dialogue';
import { identity, type Game } from '../model';
import { planPersonalPractice, type PersonalCaseSource, type PersonalPracticeConfig } from '../simulation/personal-practice';
import type { PrescriptionIdentity } from '../simulation/model';
import type { TeacherVersionReader } from '../simulation/teacher-loader';

export interface PersonalPracticeResource {
  source: PersonalCaseSource;
  config: PersonalPracticeConfig;
  /** Explicit teacher-approved identity-to-reference bindings for locally assigned medicine IDs. */
  bindings: readonly { identity: PrescriptionIdentity; teachingMedicineId: string }[];
}

export class OperationReadError extends Error {
  constructor(readonly status: number) {
    super(`Operation resource failed: HTTP ${status}`);
  }
}

async function read(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(import.meta.env.BASE_URL + path, { signal, cache: 'no-store' });
  if (!response.ok) throw new OperationReadError(response.status);
  if (response.headers.get('content-type')?.includes('text/html')) throw new OperationReadError(404);
  return response.json();
}

export function browserTeacherReader(signal?: AbortSignal): TeacherVersionReader {
  return {
    readV1Index: () => read('teaching/index.json', signal),
    readV2Index: () => read('simulation/index.json', signal),
    // The common loader verifies the path and edition version before exposing content.
    readManifest: (path) => read('simulation/' + path, signal),
  };
}

export function planPersonalResource(game: Game, resource: PersonalPracticeResource) {
  if (!Array.isArray(resource.bindings)) throw new Error('Invalid personal mapping list');
  const approved = new Map<string, string>();
  const references = new Map(resource.source.medicines.map((item) => [item.id, item]));
  for (const { identity: fields, teachingMedicineId } of resource.bindings) {
    if (!fields || ![fields.genericName, fields.strength, fields.dosageFormId]
      .every((field) => typeof field === 'string' && field.trim()) || !references.has(teachingMedicineId)) {
      throw new Error('Invalid personal identity binding');
    }
    const key = identity(fields);
    const previousId = approved.get(key);
    if (previousId !== undefined) {
      const previous = references.get(previousId)!;
      const candidate = references.get(teachingMedicineId)!;
      const safety = (item: typeof candidate) => JSON.stringify([
        item.drugClassId, item.pregnancyStatus, item.indicationIds && [...item.indicationIds].sort(),
      ]);
      if (resource.source.rulesVersion !== 'phase2a-2' || identity(previous) !== key ||
          identity(candidate) !== key || safety(previous) !== safety(candidate)) {
        throw new Error('Ambiguous personal identity binding');
      }
      // Equivalent RX IDs can share a student mapping only when their OTC metadata agrees.
    } else approved.set(key, teachingMedicineId);
  }
  return planPersonalPractice(game, resource.source, resource.config, {
    sourceVersion: resource.config.sourceVersion,
    taxonomyVersion: resource.config.taxonomyVersion,
    bindings: game.catalog.flatMap((medicine) => {
      const teachingMedicineId = approved.get(identity(medicine));
      return teachingMedicineId ? [{ medicineId: medicine.id, teachingMedicineId }] : [];
    }),
  });
}

export async function loadPersonalPractice(game: Game, signal?: AbortSignal) {
  const resource = await read('simulation/personal.json', signal) as PersonalPracticeResource;
  return { plan: planPersonalResource(game, resource), taxonomy: structuredClone(resource.source.taxonomy) };
}

export async function loadPatientDialogue(
  mode: 'personal' | 'teacher', version: string, signal: AbortSignal,
) {
  const paths = mode === 'teacher'
    ? [`simulation/dialogue/teacher/${encodeURIComponent(version)}.json`, 'simulation/dialogue.json']
    : ['simulation/dialogue.json'];
  for (const path of paths) {
    try {
      const data = validateDialogue(await read(path, signal));
      const expected = mode === 'personal' ? data.personalSourceVersion : data.teacherVersion;
      if (expected === version) return data;
    } catch {
      if (signal.aborted) return undefined;
    }
  }
}
