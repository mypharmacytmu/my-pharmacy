import { stableId, validateDictionary, validateDictionaryTransition, type Dictionary, type DictionaryKind, type Term } from '../case-bank/model';
import { googleSession } from './session';
import { PublicSheetsRepository } from './published';
import { recordsByRange, SheetsClient } from './sheets';

export interface DictionaryAddition { kind: DictionaryKind; id: string; label: string }
export interface PreparedDictionaryAddition {
  base: Dictionary;
  dictionary: Dictionary;
  item: DictionaryAddition & { status: 'active' };
  sha256: string;
}

type AuditResult = 'started' | 'failed' | 'published';
export interface DictionaryPublicationAccess {
  readCurrent(): Promise<Dictionary | undefined>;
  readVersion(versionId: string): Promise<Dictionary | undefined>;
  writeVersion(prepared: PreparedDictionaryAddition, publishedAt: string): Promise<void>;
  activate(prepared: PreparedDictionaryAddition, publishedAt: string): Promise<void>;
  audit(event: { publicationId: string; result: AuditResult; prepared: PreparedDictionaryAddition; actor: string; at: string; error?: string }): Promise<void>;
}

const digest = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))]
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');

export async function prepareDictionaryAddition(base: Dictionary, input: DictionaryAddition): Promise<PreparedDictionaryAddition> {
  validateDictionary(base);
  const id = input.id.trim();
  const label = input.label.trim();
  if (!stableId.test(id)) throw new Error('分類 ID 必須為 1–80 字元，只能使用英數字、底線或連字號，且須以英數字開頭。');
  if (!label) throw new Error('顯示名稱不得空白。');
  const existing = base[input.kind].find((term) => term.id.toLowerCase() === id.toLowerCase());
  if (existing) throw new Error(`分類 ID 已存在：${existing.id}`);
  const item = { kind: input.kind, id, label, status: 'active' as const };
  const terms = [...base[input.kind], { id, label, status: 'active' as const }];
  const seed = await digest({ baseVersion: base.version, kind: input.kind, id, label, terms });
  const dictionary = validateDictionary({ ...base, version: `taxonomy-${seed.slice(0, 16)}`, [input.kind]: terms });
  validateDictionaryTransition(base, dictionary);
  return { base, dictionary, item, sha256: await digest(dictionary) };
}

function sameDictionary(left: Dictionary, right: Dictionary) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function publishDictionaryAddition(
  access: DictionaryPublicationAccess,
  base: Dictionary,
  input: DictionaryAddition,
  actor: string,
  now = () => new Date().toISOString(),
) {
  const current = await access.readCurrent() ?? base;
  const already = current[input.kind].find((term) => term.id.toLowerCase() === input.id.trim().toLowerCase());
  if (already) {
    if (already.label === input.label.trim() && already.status === 'active')
      return { dictionary: current, item: { ...input, id: already.id, label: already.label, status: 'active' as const }, publishedAt: '' , repeated: true as const };
    throw new Error(`分類 ID 已存在且內容不同：${already.id}`);
  }
  if (current.version !== base.version) throw new Error(`目前正式字典已更新為 ${current.version}，請重新載入後再新增。`);
  const prepared = await prepareDictionaryAddition(current, input);
  const publicationId = crypto.randomUUID();
  const at = now();
  await access.audit({ publicationId, result: 'started', prepared, actor, at });
  try {
    const existing = await access.readVersion(prepared.dictionary.version);
    if (existing && !sameDictionary(existing, prepared.dictionary)) throw new Error('相同版本 ID 已存在不同內容，未切換目前版本。');
    if (!existing) await access.writeVersion(prepared, at);
    const verified = await access.readVersion(prepared.dictionary.version);
    if (!verified || !sameDictionary(verified, prepared.dictionary)) throw new Error('字典寫入後讀回驗證失敗；目前版本未切換。');
    await access.activate(prepared, at);
    const active = await access.readCurrent();
    if (!active || !sameDictionary(active, prepared.dictionary)) throw new Error('目前版本指標更新後讀回驗證失敗。');
    await access.audit({ publicationId, result: 'published', prepared, actor, at });
    return { dictionary: active, item: prepared.item, publishedAt: at, repeated: false as const };
  } catch (error) {
    await access.audit({ publicationId, result: 'failed', prepared, actor, at, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

type Row = Record<string, string | number | boolean>;
const text = (row: Row, key: string) => String(row[key] ?? '');
const rowTerm = (row: Row): Term => ({ id: text(row, 'term_id'), label: text(row, 'label'), status: text(row, 'status') as Term['status'] });

export class GoogleDictionaryPublicationAccess implements DictionaryPublicationAccess {
  private readonly publicClient: SheetsClient;
  private readonly privateClient: SheetsClient;
  private readonly repository: PublicSheetsRepository;
  constructor() {
    const session = googleSession();
    if (!session) throw new Error('直接發布字典前必須以有權限的教師 Google 帳號登入。');
    this.publicClient = new SheetsClient(session.config.publicSpreadsheetId, { accessToken: session.accessToken });
    this.privateClient = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
    this.repository = new PublicSheetsRepository(session.config, this.publicClient);
  }
  readCurrent() { this.repository.clearPageCache(); return this.repository.publishedDictionary(); }
  async taxonomyTables() {
    return recordsByRange(await this.publicClient.batchGet(['taxonomy_versions!A:F', 'taxonomy_terms!A:E']));
  }
  async readVersion(versionId: string) {
    const tables = await this.taxonomyTables();
    const header = (tables.get('taxonomy_versions') ?? []).find((row) => text(row, 'version_id') === versionId);
    if (!header) return undefined;
    const unique = new Map<string, Row>();
    for (const row of (tables.get('taxonomy_terms') ?? []).filter((item) => text(item, 'version_id') === versionId)) {
      const key = `${text(row, 'kind')}/${text(row, 'term_id').toLowerCase()}`;
      const previous = unique.get(key);
      if (previous && JSON.stringify(previous) !== JSON.stringify(row)) throw new Error('字典版本含互相衝突的重複項目。');
      unique.set(key, row);
    }
    const dictionary = validateDictionary({ schemaVersion: 1, version: versionId,
      indications: [...unique.values()].filter((row) => text(row, 'kind') === 'indication').map(rowTerm),
      drugClasses: [...unique.values()].filter((row) => text(row, 'kind') === 'drug_class').map(rowTerm) });
    if (Number(header.indication_count) !== dictionary.indications.length || Number(header.drug_class_count) !== dictionary.drugClasses.length ||
        text(header, 'sha256') !== await digest(dictionary)) throw new Error('字典版本中繼資料與讀回內容不一致。');
    return dictionary;
  }
  async writeVersion(prepared: PreparedDictionaryAddition, publishedAt: string) {
    const tables = await this.taxonomyTables();
    const version = prepared.dictionary.version;
    const existingTerms = new Set((tables.get('taxonomy_terms') ?? []).filter((row) => text(row, 'version_id') === version)
      .map((row) => `${text(row, 'kind')}/${text(row, 'term_id').toLowerCase()}`));
    const rows = [
      ...prepared.dictionary.indications.map((term) => ['indication', term] as const),
      ...prepared.dictionary.drugClasses.map((term) => ['drug_class', term] as const),
    ].filter(([kind, term]) => !existingTerms.has(`${kind}/${term.id.toLowerCase()}`))
      .map(([kind, term]) => [version, kind, term.id, term.label, term.status]);
    if (rows.length) await this.publicClient.append('taxonomy_terms!A:E', rows);
    if (!(tables.get('taxonomy_versions') ?? []).some((row) => text(row, 'version_id') === version))
      await this.publicClient.append('taxonomy_versions!A:F', [[version, prepared.base.version, publishedAt, prepared.sha256,
        prepared.dictionary.indications.length, prepared.dictionary.drugClasses.length]]);
    this.repository.clearPageCache();
  }
  async activate(prepared: PreparedDictionaryAddition, publishedAt: string) {
    const current = await this.readCurrent();
    if (current?.version === prepared.dictionary.version) return;
    await this.publicClient.append('publication_index!A:F', [['taxonomy', 'CURRENT', true, prepared.dictionary.version, publishedAt, prepared.sha256]]);
    this.repository.clearPageCache();
  }
  async audit(event: Parameters<DictionaryPublicationAccess['audit']>[0]) {
    await this.privateClient.append('publication_audit!A:J', [[event.publicationId, 'taxonomy', event.prepared.item.id,
      event.prepared.dictionary.version, 'CURRENT', event.result, event.prepared.sha256, event.actor, event.at,
      JSON.stringify({ kind: event.prepared.item.kind, itemId: event.prepared.item.id, ...(event.error && { error: event.error }) })]]);
  }
}

export async function publishSingleDictionaryItem(base: Dictionary, input: DictionaryAddition) {
  const session = googleSession();
  if (!session) throw new Error('直接發布字典前必須以有權限的教師 Google 帳號登入。');
  return publishDictionaryAddition(new GoogleDictionaryPublicationAccess(), base, input, session.email);
}
