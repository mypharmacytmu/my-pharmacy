import { validateDialogue } from './dialogue';
import { identity, type Game } from '../model';
import { planPersonalPractice, type PersonalCaseSource, type PersonalPracticeConfig } from '../simulation/personal-practice';
import type { PrescriptionIdentity } from '../simulation/model';
import type { TeacherVersionReader } from '../simulation/teacher-loader';
import { publicSheetsRepository, sheetsTeacherReader } from '../google/published';
import { validateLibraryIndex, type LibraryIndex } from '../case-bank/library';

export interface PersonalPracticeResource {
  source: PersonalCaseSource;
  config: PersonalPracticeConfig;
  /** Explicit teaching identity-to-reference bindings for locally assigned medicine IDs. */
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
  const legacy = () => read('teaching/index.json', signal);
  return {
    readV1Index: legacy,
    readV2Index: async () => (await publicSheetsRepository(signal))?.simulationIndex(signal) ?? read('simulation/index.json', signal),
    // The common loader verifies the path and edition version before exposing content.
    readManifest: async (path, code) => {
      const repository = await publicSheetsRepository(signal);
      if (!repository) return read('simulation/' + path, signal);
      return sheetsTeacherReader(repository, legacy, signal).readManifest(path, code);
    },
  };
}

export function planPersonalResource(game: Game, resource: PersonalPracticeResource) {
  if (!Array.isArray(resource.bindings)) throw new Error('Invalid personal mapping list');
  const mapped = new Map<string, string>();
  const references = new Map(resource.source.medicines.map((item) => [item.id, item]));
  for (const { identity: fields, teachingMedicineId } of resource.bindings) {
    if (!fields || ![fields.genericName, fields.strength, fields.dosageFormId]
      .every((field) => typeof field === 'string' && field.trim()) || !references.has(teachingMedicineId)) {
      throw new Error('Invalid personal identity binding');
    }
    const key = identity(fields);
    const previousId = mapped.get(key);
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
    } else mapped.set(key, teachingMedicineId);
  }
  return planPersonalPractice(game, resource.source, resource.config, {
    sourceVersion: resource.config.sourceVersion,
    taxonomyVersion: resource.config.taxonomyVersion,
    bindings: game.catalog.flatMap((medicine) => {
      const teachingMedicineId = mapped.get(identity(medicine));
      return teachingMedicineId ? [{ medicineId: medicine.id, teachingMedicineId }] : [];
    }),
  });
}

export function applyPublishedCaseStates(config: PersonalPracticeConfig, index: LibraryIndex) {
  const eligibleCaseIds = config.eligibleCaseIds;
  if (!eligibleCaseIds) return config;
  return { ...config, eligibleCaseIds: eligibleCaseIds.filter((id) =>
    !Object.hasOwn(index.cases, id) || index.cases[id].active) };
}

export async function loadPersonalPractice(game: Game, signal?: AbortSignal) {
  const repository = await publicSheetsRepository(signal);
  const cloud = await repository?.personalPractice(signal);
  if (cloud) {
    if (!cloud.caseCount) return {
      plan: {
        status: 'cannot_start' as const, reason: 'no_eligible_cases' as const,
        practiceVersion: cloud.source.version, sourceVersion: cloud.source.version,
        taxonomyVersion: cloud.source.taxonomy.taxonomyVersion,
        planned: { otc: 4, prescription: 2 }, actual: { otc: 0, prescription: 0 },
        shortfalls: [
          { kind: 'otc' as const, missing: 4, reason: 'insufficient_eligible_cases' as const },
          { kind: 'prescription' as const, missing: 2, reason: 'insufficient_eligible_cases' as const },
        ], diagnostics: [],
      },
      taxonomy: structuredClone(cloud.source.taxonomy),
    };
    return { plan: planPersonalResource(game, cloud), taxonomy: structuredClone(cloud.source.taxonomy) };
  }
  const [resource, library] = await Promise.all([
    read('simulation/personal.json', signal) as Promise<PersonalPracticeResource>,
    read('simulation/case-library/index.json', signal).then(validateLibraryIndex).catch((error) => {
      if (error instanceof OperationReadError && error.status === 404) return undefined;
      throw error;
    }),
  ]);
  if (library) resource.config = applyPublishedCaseStates(resource.config, library);
  return { plan: planPersonalResource(game, resource), taxonomy: structuredClone(resource.source.taxonomy) };
}

export async function loadPatientDialogue(
  mode: 'personal' | 'teacher', version: string, signal: AbortSignal,
) {
  if (mode === 'teacher' || mode === 'personal') {
    try {
      const repository = await publicSheetsRepository(signal);
      if (repository) return mode === 'teacher' ? {
        schemaVersion: 1 as const, personalSourceVersion: '', teacherVersion: version,
        cases: await repository.dialogue(version, signal), teacherBrands: {},
      } : {
        schemaVersion: 1 as const, personalSourceVersion: version, teacherVersion: '',
        cases: await repository.personalPracticeDialogue(version, signal), teacherBrands: {},
      };
    } catch {
      if (signal.aborted) return undefined;
    }
  }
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
