import { createHash } from 'node:crypto';
import { constants, copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { assertActiveTaxonomy } from '../src/case-bank/publication';
import { validateDialogue } from '../src/operation/dialogue';
import { revisionKey, taxonomy, validateDictionary, validateDictionaryTransition, validateDraftCases, type Dictionary, type Revision } from '../src/case-bank/model';
import { validateTeacherPublication } from '../src/simulation/teacher-publication';
import { validateSimulationIndex } from '../src/simulation/validation';
import { normalizeCode, validateIndex } from '../src/teaching';

const root = 'public/simulation';
const parse = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const lock = join(root, '.case-bank-apply.lock');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const file = process.argv[2];

if (!file || process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--apply')) {
  throw new Error('Usage: npm exec tsx -- scripts/apply-case-bank-release.ts ZIP [--apply]');
}

const input = readFileSync(file);
if (input.length > 8_000_000) throw new Error('發布包超過 8 MB。');
let inflated = 0;
let count = 0;
const archive = unzipSync(input, { filter: ({ originalSize }) => {
  inflated += originalSize;
  if (++count > 9 || inflated > 16_000_000) throw new Error('發布包大小或檔案數超過限制。');
  return true;
} });
const json = (path: string) => {
  if (!Object.hasOwn(archive, path)) throw new Error('發布包缺少 ' + path);
  return JSON.parse(strFromU8(archive[path]));
};
const manifest = json('release.json');
const dictionaryOnly = manifest.kind === 'dictionary';
if (manifest.kind !== undefined && !dictionaryOnly) throw new Error('發布包類型無效。');
const hasTaxonomy = Object.hasOwn(archive, 'taxonomy-proposal.json');
if (dictionaryOnly && !hasTaxonomy) throw new Error('字典發布提案缺漏。');
const taxonomyProposal = hasTaxonomy ? json('taxonomy-proposal.json') : undefined;
const proposal = dictionaryOnly ? undefined : json('index-proposal.json');
const { version } = manifest;
if (manifest.schemaVersion !== 1 || typeof version !== 'string' || !/^[a-z0-9-]{1,80}$/.test(version))
  throw new Error('發布包版本無效。');
const assessmentPaths = dictionaryOnly ? [] : [
  `${root}/versions/${version}.json`,
  `${root}/dialogue/teacher/${version}.json`,
  `${root}/case-bank/${version}.json`,
  'index-proposal.json', 'validation.json',
];
const candidateVersion = taxonomyProposal?.version;
if (hasTaxonomy && (typeof candidateVersion !== 'string' || !/^[a-z0-9-]{1,80}$/.test(candidateVersion) ||
    (dictionaryOnly && candidateVersion !== version))) throw new Error('字典版本提案無效。');
const taxonomyFile = hasTaxonomy ? `${root}/taxonomies/${candidateVersion}.json` : undefined;
const paths = [...assessmentPaths, ...(taxonomyFile ? ['taxonomy-proposal.json', taxonomyFile] : [])];
const additions = [...assessmentPaths.slice(0, 3), ...(taxonomyFile ? [taxonomyFile] : [])];
const allowed = new Set([...paths, 'release.json', 'REVIEW.txt']);
if (Object.keys(archive).length !== allowed.size || Object.keys(archive).some((path) => !allowed.has(path)) ||
    !Array.isArray(manifest.files) || manifest.files.length !== paths.length) throw new Error('發布包檔案清單不正確。');
for (const path of paths) {
  if (!archive[path] || manifest.files.filter((item: { path: string }) => item.path === path).length !== 1 ||
      manifest.files.find((item: { path: string }) => item.path === path)?.sha256 !== hash(archive[path])) {
    throw new Error('雜湊不符：' + path);
  }
}

const applying = process.argv[3] === '--apply';
if (applying) writeFileSync(lock, String(process.pid), { flag: 'wx' });
let temporary: string | undefined;
const written: string[] = [];
const replaced: { path: string; original: Buffer }[] = [];
const temporaryIndices: string[] = [];
const registryPath = join(root, 'taxonomies/index.json');
function replaceIndex(path: string, content: unknown) {
  const original = readFileSync(path);
  const scratch = path + '.case-bank-' + process.pid + '.tmp';
  writeFileSync(scratch, JSON.stringify(content, null, 2) + '\n', { flag: 'wx' });
  temporaryIndices.push(scratch);
  renameSync(scratch, path);
  replaced.push({ path, original });
}
try {
  const teaching = validateIndex(parse('public/teaching/index.json'));
  const current = validateSimulationIndex(parse(join(root, 'index.json')), teaching);
  const registry = parse(registryPath);
  const validVersion = (item: unknown) => typeof item === 'string' && /^[a-z0-9-]{1,80}$/.test(item);
  if (registry.schemaVersion !== 1 || !Array.isArray(registry.versions) || !registry.versions.every(validVersion) ||
      new Set(registry.versions).size !== registry.versions.length || !registry.versions.includes(registry.current))
    throw new Error('正式字典索引無效。');
  let dictionary: Dictionary | undefined;
  let nextRegistry = registry;
  if (taxonomyFile) {
    if (taxonomyProposal.schemaVersion !== 1 || taxonomyProposal.baseVersion !== registry.current ||
        typeof taxonomyProposal.approvedAt !== 'string' || !Number.isFinite(Date.parse(taxonomyProposal.approvedAt)) ||
        registry.versions.includes(candidateVersion) || existsSync(taxonomyFile))
      throw new Error('字典提案過時、未核准或版本已存在。');
    const prior = validateDictionary(parse(join(root, 'taxonomies', registry.current + '.json')));
    dictionary = validateDictionary(json(taxonomyFile));
    if (prior.version !== registry.current || dictionary.version !== candidateVersion) throw new Error('字典檔與索引版本不一致。');
    validateDictionaryTransition(prior, dictionary);
    nextRegistry = { ...registry, current: candidateVersion, versions: [...registry.versions, candidateVersion] };
  }
  let next = current;
  let code = '';
  if (!dictionaryOnly) {
    code = normalizeCode(proposal.code);
    if (code !== proposal.code || proposal.entry?.manifest !== `versions/${version}.json`) throw new Error('索引提案不符。');
    if (Object.hasOwn(current.codes, code) || Object.hasOwn(teaching.codes, code) ||
        Object.values(current.codes).some((entry) => entry.manifest === proposal.entry.manifest) ||
        assessmentPaths.slice(0, 3).some(existsSync)) throw new Error('代碼或檔案已存在，不能覆寫。');
    next = validateSimulationIndex({ ...current, codes: { ...current.codes, [code]: proposal.entry } }, teaching);
    const publication = validateTeacherPublication(json(assessmentPaths[0]), proposal.entry.manifest);
    const sidecar = validateDialogue(json(assessmentPaths[1]));
    const metadata = json(assessmentPaths[2]);
    const reviews: Revision[] = metadata.revisions;
    const byId = new Map(publication.edition.cases.map((item) => [item.id, item]));
    const dictVersion = publication.edition.taxonomy.taxonomyVersion;
    if (!/^[a-z0-9-]{1,80}$/.test(dictVersion)) throw new Error('分類版本無效。');
    if (!nextRegistry.versions.includes(dictVersion) || (dictionary && dictionary.version !== dictVersion))
      throw new Error('評量依賴未登錄或不相符的字典版本。');
    const dict = dictionary ?? validateDictionary(parse(join(root, 'taxonomies', dictVersion + '.json')));
    assertActiveTaxonomy(dict, publication.edition.cases, publication.edition.pharmacy.medicines, publication.edition.pharmacy.racks);
    if (JSON.stringify(taxonomy(dict)) !== JSON.stringify(publication.edition.taxonomy))
      throw new Error('分類快照與正式字典版本不符。');
    if (sidecar.teacherVersion !== version || sidecar.personalSourceVersion !== '' ||
        metadata.schemaVersion !== 1 || metadata.version !== version || metadata.code !== code ||
        typeof metadata.name !== 'string' || !metadata.name.trim() ||
        !Array.isArray(reviews) || reviews.length !== byId.size ||
        reviews.some((item) => item.review !== '已核准' || item.status !== 'active' ||
          JSON.stringify(item.question) !== JSON.stringify(byId.get(item.caseId)) ||
          JSON.stringify(item.dialogue) !== JSON.stringify(sidecar.cases[item.caseId])) ||
        new Set(reviews.map(({ caseId }) => caseId)).size !== byId.size ||
        Object.keys(sidecar.cases).some((id) => !byId.has(id))) throw new Error('評量、對話與修訂快照不一致。');
    validateDraftCases(reviews, publication.edition.pharmacy.medicines, dict);
    const revisions = new Map(reviews.map((item) => [revisionKey(item), item]));
    for (const { manifest: oldManifest } of Object.values(current.codes)) {
      const previousPath = join(root, 'case-bank', oldManifest.slice('versions/'.length));
      if (!existsSync(previousPath)) continue;
      for (const previous of parse(previousPath).revisions as Revision[]) {
        const candidate = revisions.get(revisionKey(previous));
        if (candidate && JSON.stringify(candidate) !== JSON.stringify(previous)) {
          // The public catalog may mark a previously exported draft as published.
          if (JSON.stringify({ ...candidate, stage: previous.stage }) !== JSON.stringify(previous))
            throw new Error('既有修訂內容不可覆寫：' + revisionKey(previous));
        }
      }
    }
  }
  temporary = mkdtempSync(join(tmpdir(), 'pharmacy-case-bank-'));
  const staged = join(temporary, 'simulation');
  cpSync(root, staged, { recursive: true });
  for (const path of additions) {
    const destination = join(staged, path.slice(root.length + 1));
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, archive[path], { flag: 'wx' });
  }
  if (!dictionaryOnly) writeFileSync(join(staged, 'index.json'), JSON.stringify(next, null, 2) + '\n');
  if (taxonomyFile) writeFileSync(join(staged, 'taxonomies/index.json'), JSON.stringify(nextRegistry, null, 2) + '\n');
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/validate-teacher-workbook.ts', staged, 'HEAD'], { stdio: 'inherit' });
  if (applying) {
    for (const path of additions) {
      mkdirSync(dirname(path), { recursive: true });
      copyFileSync(join(staged, path.slice(root.length + 1)), path, constants.COPYFILE_EXCL);
      written.push(path);
    }
    if (taxonomyFile) replaceIndex(registryPath, nextRegistry);
    if (!dictionaryOnly) replaceIndex(join(root, 'index.json'), next);
  }
  console.log(applying ? '已套用到本機工作樹，請審查後提交。' : '驗證通過，驗證模式未寫入工作樹。', code, version);
} catch (error) {
  for (const { path, original } of replaced.reverse()) writeFileSync(path, original);
  for (const path of written) rmSync(path, { force: true });
  throw error;
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
  if (applying) {
    for (const path of temporaryIndices) rmSync(path, { force: true });
    rmSync(lock, { force: true });
  }
}
