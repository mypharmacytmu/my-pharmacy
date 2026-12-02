import { dictionaryChanges, revisionKey, validateBackup, type Bank, type Dictionary, type Revision } from './model';

export function createBackup(bank: Bank, official: Dictionary) {
  const createdAt = new Date().toISOString();
  return {
    schemaVersion: 2, createdAt, baseDictionaryVersion: bank.dictionaryDraft?.baseVersion ?? official.version,
    bank: { ...bank, updatedAt: bank.updatedAt || createdAt },
  };
}

export function inspectBackup(raw: unknown, official: Dictionary, published: Revision[], dictionaries: ReadonlyMap<string, Dictionary>) {
  const envelope = raw as Partial<ReturnType<typeof createBackup>> | null;
  if (!envelope || (envelope.schemaVersion !== 2 && (raw as Bank)?.schemaVersion !== 1))
    throw new Error('備份格式版本不支援。請選擇題庫備份檔。');
  if (envelope.schemaVersion === 2) {
    const base = envelope.baseDictionaryVersion;
    if (typeof base !== 'string' || !dictionaries.has(base)) throw new Error('備份的原始字典版本尚未登錄，無法安全還原。');
    if (envelope.bank?.dictionaryDraft && envelope.bank.dictionaryDraft.baseVersion !== base)
      throw new Error('備份的原始版本與字典草稿不一致。');
    if (typeof envelope.createdAt !== 'string' || !Number.isFinite(Date.parse(envelope.createdAt)))
      throw new Error('備份建立時間無效。');
    return { bank: validateBackup(envelope.bank, official, published, dictionaries), createdAt: envelope.createdAt, base };
  }
  const bank = validateBackup(raw, official, published, dictionaries);
  return { bank, createdAt: bank.updatedAt, base: bank.dictionaryDraft?.baseVersion ?? '' };
}

export function backupCounts(bank: Bank, dictionaries: ReadonlyMap<string, Dictionary>) {
  const draft = bank.dictionaryDraft;
  const base = draft && dictionaries.get(draft.baseVersion);
  const modifications = draft && base ? dictionaryChanges(base, draft.dictionary) : undefined;
  return { cases: bank.revisions.length, medicines: bank.medicines.length, assessments: bank.assessments.length,
    changes: modifications ? modifications.added + modifications.impacted.length : 0 };
}

export function backupOverlap(current: Bank, incoming: Bank) {
  const overlap = (before: string[], after: string[]) => {
    const next = new Set(after);
    return [...new Set(before)].filter((key) => next.has(key));
  };
  const key = ({ code, version }: Bank['assessments'][number]) => code || version;
  return {
    cases: overlap(current.revisions.map(revisionKey), incoming.revisions.map(revisionKey)),
    medicines: overlap(current.medicines.map(({ id }) => id), incoming.medicines.map(({ id }) => id)),
    assessments: overlap(current.assessments.map(key), incoming.assessments.map(key)),
    dictionary: current.dictionaryDraft?.dictionary.version,
  };
}
