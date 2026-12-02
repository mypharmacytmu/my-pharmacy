import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { jsonBytes, libraryIndexPath, libraryRoot, medicinePath, mergeLibraryIndex, revisionPath, validateLibraryIndex, type LibraryProposal } from '../src/case-bank/library';
import { stableId, validateDictionary, validateDictionaryTransition } from '../src/case-bank/model';
import { hashFile } from './check-case-library';

const root = 'public/simulation/';
const registryPath = root + 'taxonomies/index.json';
const lock = root + '.case-bank-apply.lock';
const [file, option, ...rest] = process.argv.slice(2);
if (!file || rest.length || (option && option !== '--apply')) throw new Error('Usage: apply-case-library-release.ts ZIP [--apply]');
const input = readFileSync(file);
if (input.length > 14_000_000) throw new Error('發布包超過 14 MB。');
let inflated = 0;
let count = 0;
const archive = unzipSync(input, { filter: ({ originalSize }) => {
  inflated += originalSize;
  if (++count > 1008 || inflated > 32_000_000) throw new Error('發布包大小或檔案數超過限制。');
  return true;
} });
const bytes = (path: string) => {
  if (!Object.hasOwn(archive, path)) throw new Error('發布包缺少：' + path);
  return archive[path];
};
const json = (path: string) => JSON.parse(strFromU8(bytes(path)));
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const release = json('release.json');
const proposal: LibraryProposal = json('library-proposal.json');
if (release.schemaVersion !== 1 || release.kind !== 'case-library' || !Array.isArray(release.files) ||
    proposal.schemaVersion !== 1 || !Array.isArray(proposal.cases) || (!proposal.cases.length && !proposal.medicineCatalog))
  throw new Error('此 ZIP 不是有效的案例題庫發布包。');
const payload = ['library-proposal.json', 'validation.json'];
const additions: string[] = [];
for (const item of proposal.cases) {
  if (!item || typeof item.id !== 'string' || !stableId.test(item.id) ||
      (item.revision && (typeof item.revision.revisionId !== 'string' || !stableId.test(item.revision.revisionId))))
    throw new Error('案例或修訂 ID 格式無效。');
  if (item.revision) additions.push(libraryRoot + revisionPath(item.id, item.revision.revisionId));
}
if (proposal.medicineCatalog) {
  if (typeof proposal.medicineCatalog.version !== 'string' || !stableId.test(proposal.medicineCatalog.version)) throw new Error('藥品版本格式無效。');
  additions.push(libraryRoot + medicinePath(proposal.medicineCatalog.version));
}
const dictionaryProposal = Object.hasOwn(archive, 'taxonomy-proposal.json') ? json('taxonomy-proposal.json') : undefined;
const dictionaryFile = dictionaryProposal && typeof dictionaryProposal.version === 'string' &&
  /^[a-z0-9-]{1,80}$/.test(dictionaryProposal.version) ? root + 'taxonomies/' + dictionaryProposal.version + '.json' : undefined;
if (dictionaryProposal && !dictionaryFile) throw new Error('字典提案版本無效。');
if (dictionaryFile) { additions.push(dictionaryFile); payload.push('taxonomy-proposal.json'); }
payload.push(...additions);
const allowed = new Set([...payload, 'release.json', 'REVIEW.txt']);
if (Object.keys(archive).length !== allowed.size || Object.keys(archive).some((path) => !allowed.has(path)) ||
    release.files.length !== payload.length || new Set(payload).size !== payload.length) throw new Error('發布包含未知或重複檔案。');
for (const path of payload) {
  const matches = release.files.filter((row: { path: string }) => row?.path === path);
  if (matches.length !== 1 || matches[0].sha256 !== hashFile(bytes(path))) throw new Error('發布包雜湊不符：' + path);
}

if (option) writeFileSync(lock, String(process.pid), { flag: 'wx' });
const changes: { path: string; original?: Buffer }[] = [];
const scratch: string[] = [];
let temporary: string | undefined;
try {
  const current = validateLibraryIndex(read(libraryIndexPath));
  if (proposal.baseSha256 !== hashFile(jsonBytes(current))) throw new Error('公開題庫已更新或此包已套用，請從最新索引重新產生。');
  const merged = mergeLibraryIndex(current, proposal);
  const registry = read(registryPath);
  if (dictionaryFile) {
    if (dictionaryProposal.schemaVersion !== 1 || registry.current !== dictionaryProposal.baseVersion ||
        registry.versions.includes(dictionaryProposal.version) || typeof dictionaryProposal.approvedAt !== 'string' ||
        !Number.isFinite(Date.parse(dictionaryProposal.approvedAt))) throw new Error('字典版本已存在、過時或未核准。');
    const proposed = validateDictionary(json(dictionaryFile));
    if (proposed.version !== dictionaryProposal.version) throw new Error('字典與提案不一致。');
    validateDictionaryTransition(validateDictionary(read(root + 'taxonomies/' + registry.current + '.json')), proposed);
    registry.versions.push(proposed.version);
    registry.current = proposed.version;
  }
  temporary = mkdtempSync(join(tmpdir(), 'my-pharmacy-case-library-'));
  const staged = join(temporary, 'simulation');
  cpSync(root, staged, { recursive: true });
  const destination = (path: string) => join(staged, path.slice(root.length));
  for (const path of additions) {
    mkdirSync(dirname(destination(path)), { recursive: true });
    writeFileSync(destination(path), bytes(path), { flag: 'wx' });
  }
  const indexes = [libraryIndexPath, ...(dictionaryFile ? [registryPath] : [])];
  writeFileSync(destination(libraryIndexPath), jsonBytes(merged));
  if (dictionaryFile) writeFileSync(destination(registryPath), jsonBytes(registry));
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/validate-teacher-workbook.ts', staged, 'HEAD'], { stdio: 'inherit' });
  if (option) {
    for (const path of additions) {
      mkdirSync(dirname(path), { recursive: true });
      copyFileSync(destination(path), path, constants.COPYFILE_EXCL);
      changes.push({ path });
    }
    for (const path of indexes) {
      const original = readFileSync(path);
      const pending = path + '.library-' + process.pid + '.tmp';
      copyFileSync(destination(path), pending, constants.COPYFILE_EXCL);
      scratch.push(pending);
      renameSync(pending, path);
      changes.push({ path, original });
    }
  }
  console.log(option ? '案例題庫更新已套用到本機，請審查後提交。' : '案例題庫發布包驗證通過；工作樹未寫入。');
} catch (error) {
  for (const { path, original } of changes.reverse()) {
    if (original) writeFileSync(path, original); else rmSync(path, { force: true });
  }
  throw error;
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
  for (const path of scratch) if (existsSync(path)) rmSync(path);
  if (option) rmSync(lock, { force: true });
}
