import { checkCaseLibrary } from './check-case-library';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertActiveTaxonomy } from '../src/case-bank/publication';
import { taxonomy, validateDictionary, validateDictionaryTransition, type Dictionary } from '../src/case-bank/model';
import { c05Positions } from '../src/c05';
import { forms, slots } from '../src/model';
import { planPersonalResource, type PersonalPracticeResource } from '../src/operation/data';
import { validateDialogue } from '../src/operation/dialogue';
import { validateTeacherPublication } from '../src/simulation/teacher-publication';
import { validateSimulationIndex, SimulationValidationError } from '../src/simulation/validation';
import { validateIndex } from '../src/teaching';

function read(file: string) { return JSON.parse(readFileSync(file, 'utf8')); }
function samePublishedJson(before: Buffer, current: Buffer) {
  return before.toString('utf8').replace(/\r\n/g, '\n') === current.toString('utf8').replace(/\r\n/g, '\n');
}

if (process.argv[2] === '--fields') {
  console.log(JSON.stringify({
    racks: c05Positions.map(({ id }) => id), slots: slots.length,
    forms: forms.map(([id, label]) => ({ id, label })),
  }));
} else {
  try {
    const root = process.argv[2];
    const legacy = validateIndex(read('public/teaching/index.json'));
    const index = validateSimulationIndex(read(join(root, 'index.json')), legacy);
    const personal: PersonalPracticeResource = read(join(root, 'personal.json'));
    const plan = planPersonalResource({ layout: 'c05', catalog: [], racks: [] }, personal);
    // A published pool may contain fewer than the preferred 4 OTC / 2 RX.
    // The student UI reports the shortfall and must never duplicate questions.
    if (plan.status !== 'ready') throw new Error('個人練習沒有可用案例');
    const dialogue = validateDialogue(read(join(root, 'dialogue.json')));
    if (dialogue.personalSourceVersion !== personal.source.version) {
      throw new Error('個人練習與對話的版本不相符');
    }

    const base = process.argv[3];
    const tracked = (path: string) => `public/simulation/${path}`;
    const previous = (path: string) => execFileSync('git', ['show', `${base}:${tracked(path)}`]);
    const priorPaths = base && !/^0{40}$/.test(base)
      ? new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', base, '--', 'public/simulation'], { encoding: 'utf8' }).trim().split('\n'))
      : new Set<string>();
    if (priorPaths.has(tracked('index.json'))) {
      const old = validateSimulationIndex(JSON.parse(previous('index.json').toString()), legacy);
      for (const [code, { manifest }] of Object.entries(old.codes)) {
        if (index.codes[code]?.manifest !== manifest) throw new Error(`既有教師代碼 ${code} 的版本不可重新指派或移除`);
        const edition = validateTeacherPublication(JSON.parse(previous(manifest).toString()), manifest).edition;
        for (const path of [manifest, `dialogue/teacher/${edition.version}.json`, `case-bank/${edition.version}.json`]) {
          if (priorPaths.has(tracked(path)) && !samePublishedJson(previous(path), readFileSync(join(root, path)))) {
            throw new Error(`已發布教師檔案不可修改：${path}`);
          }
        }
      }
    }

    for (const trackedPath of priorPaths) {
      if (!/^public\/simulation\/taxonomies\/(?!index\.json$)[a-z0-9-]+\.json$/.test(trackedPath)) continue;
      const path = trackedPath.slice('public/simulation/'.length);
      if (!samePublishedJson(previous(path), readFileSync(join(root, path))))
        throw new Error(`已發布分類快照不可修改：${path}`);
    }
    const dictionaryIndexPath = 'taxonomies/index.json';
    const dictionaries = new Map<string, Dictionary>();
    if (existsSync(join(root, dictionaryIndexPath))) {
      const registry = read(join(root, dictionaryIndexPath));
      if (registry.schemaVersion !== 1 || !Array.isArray(registry.versions) ||
          !registry.versions.includes(registry.current) || new Set(registry.versions).size !== registry.versions.length)
        throw new Error('分類索引無效。');
      for (const version of registry.versions) {
        if (typeof version !== 'string' || !/^[a-z0-9-]{1,80}$/.test(version)) throw new Error('分類索引版本無效。');
        const value = validateDictionary(read(join(root, 'taxonomies', version + '.json')));
        if (value.version !== version) throw new Error('索引與分類版本不一致。');
        dictionaries.set(version, value);
      }
      if (priorPaths.has(tracked(dictionaryIndexPath))) {
        const old = JSON.parse(previous(dictionaryIndexPath).toString());
        if (old.versions.some((version: string) => !dictionaries.has(version)))
          throw new Error('已發布分類版本不可從索引移除。');
        if (old.current !== registry.current) {
          if (old.versions.includes(registry.current)) throw new Error('正式字典不可倒退至已發布版本。');
          validateDictionaryTransition(dictionaries.get(old.current)!, dictionaries.get(registry.current)!);
        }
      }
    } else if (priorPaths.has(tracked(dictionaryIndexPath))) throw new Error('正式分類索引不可移除。');

    checkCaseLibrary(root, dictionaries, base);

    const personalCaseIds = personal.source.cases.map(({ id }) => id);
    const versions = new Set<string>();
    for (const { manifest } of Object.values(index.codes)) {
      const teacher = validateTeacherPublication(read(join(root, manifest)), manifest).edition;
      versions.add(teacher.version);
      const newlyPublished = Boolean(base && !/^0{40}$/.test(base) && !priorPaths.has(tracked(manifest)));
      if (existsSync(join(root, 'case-bank', teacher.version + '.json')) ||
          (newlyPublished && teacher.rulesVersion === 'phase2a-2')) {
        const dict = dictionaries.get(teacher.taxonomy.taxonomyVersion);
        if (!dict || JSON.stringify(taxonomy(dict)) !== JSON.stringify(teacher.taxonomy))
          throw new Error('題庫教師評量依賴的分類快照尚未登錄或內容不符：' + teacher.version);
        if (!priorPaths.has(tracked(manifest)))
          assertActiveTaxonomy(dict, teacher.cases, teacher.pharmacy.medicines, teacher.pharmacy.racks);
      }
      const path = join(root, 'dialogue', 'teacher', `${teacher.version}.json`);
      const sidecar = existsSync(path) ? validateDialogue(read(path)) : dialogue;
      if (sidecar.teacherVersion !== teacher.version) throw new Error(`教師對話與案例的版本不相符：${teacher.version}`);
      const ids = new Set([...teacher.cases.map(({ id }) => id),
        ...(sidecar.personalSourceVersion === personal.source.version ? personalCaseIds : [])]);
      if (Object.keys(sidecar.cases).some((id) => !ids.has(id)) && sidecar.personalSourceVersion === personal.source.version) {
        throw new Error('對話引用了未納入的案例');
      }
      const medicineIds = new Set(teacher.pharmacy.medicines.map(({ id }) => id));
      if (Object.keys(sidecar.teacherBrands).some((id) => !medicineIds.has(id))) throw new Error('商品名引用了未知藥品');
      if (dialogue.teacherVersion === teacher.version) {
        const currentIds = new Set([...teacher.cases.map(({ id }) => id), ...personalCaseIds]);
        if (Object.keys(dialogue.cases).some((id) => !currentIds.has(id))) throw new Error('對話引用了未納入的案例');
      }
    }
    if (!versions.has(dialogue.teacherVersion)) throw new Error('對話引用了未知教師版本');
  } catch (error) {
    if (error instanceof SimulationValidationError) {
      console.error(JSON.stringify({ path: error.path, caseId: error.caseId,
        medicineIds: error.medicineIds, reason: error.reason }));
    } else console.error(JSON.stringify({ reason: error instanceof Error ? error.message : '資料驗證失敗' }));
    process.exitCode = 1;
  }
}
