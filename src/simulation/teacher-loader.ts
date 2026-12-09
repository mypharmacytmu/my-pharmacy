import { normalizeCode, validateIndex } from '../teaching';
import { validateTeacherPublication, type ValidatedTeacherPublication } from './teacher-publication';
import { SimulationValidationError, validateSimulationIndex } from './validation';

export interface TeacherVersionReader {
  readV1Index(): Promise<unknown>;
  readV2Index(): Promise<unknown>;
  readManifest(path: string, code?: string): Promise<unknown>;
}

type Stage = 'v1_index' | 'v2_index' | 'manifest';
export type TeacherLoadResult =
  | { readonly status: 'loaded'; readonly code: string; readonly manifest: string; readonly publication: ValidatedTeacherPublication }
  | { readonly status: 'invalid_code' | 'not_found' | 'disabled' }
  | { readonly status: 'load_failed'; readonly stage: Stage; readonly cause: unknown }
  | { readonly status: 'validation_failed'; readonly stage: Stage; readonly error: SimulationValidationError };

function invalid(stage: Stage, error: unknown): TeacherLoadResult {
  return {
    status: 'validation_failed',
    stage,
    error: error instanceof SimulationValidationError ? error
      : new SimulationValidationError('$', 'invalid_data', error instanceof Error ? error.message : String(error)),
  };
}

export async function loadTeacherVersion(rawCode: string, reader: TeacherVersionReader): Promise<TeacherLoadResult> {
  let code: string;
  try {
    code = normalizeCode(rawCode);
  } catch {
    return { status: 'invalid_code' };
  }
  let stage: Stage = 'v1_index';
  try {
    const v1Data = await reader.readV1Index();
    let legacyIndex;
    try {
      legacyIndex = validateIndex(v1Data);
    } catch (error) {
      return invalid(stage, error);
    }

    stage = 'v2_index';
    const v2Data = await reader.readV2Index();
    let index;
    try {
      index = validateSimulationIndex(v2Data, legacyIndex);
    } catch (error) {
      return invalid(stage, error);
    }
    const entry = Object.hasOwn(index.codes, code) ? index.codes[code] : undefined;
    if (!entry) return { status: 'not_found' };
    if (!entry.active) return { status: 'disabled' };

    stage = 'manifest';
    const data = await reader.readManifest(entry.manifest, code);
    try {
      const publication = validateTeacherPublication(data, entry.manifest);
      return Object.freeze({ status: 'loaded', code, manifest: entry.manifest, publication });
    } catch (error) {
      return invalid(stage, error);
    }
  } catch (cause) {
    return { status: 'load_failed', stage, cause };
  }
}
