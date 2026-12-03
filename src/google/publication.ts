export type PublicationKind = 'assessment' | 'teaching';
export interface PublicationIndexRow { kind: PublicationKind; code: string; active: boolean; versionId: string; publishedAt: string; sha256: string }
export interface PublicationPayload { kind: PublicationKind; code: string; versionId: string; sha256: string; immutableRows: Readonly<Record<string, readonly unknown[][]>> }

export interface PublicationStore {
  findIndex(kind: PublicationKind, code: string): Promise<PublicationIndexRow | undefined>;
  hasVersion(kind: PublicationKind, versionId: string): Promise<boolean>;
  writeImmutable(payload: PublicationPayload): Promise<void>;
  verifyImmutable(payload: PublicationPayload): Promise<void>;
  activate(row: PublicationIndexRow): Promise<void>;
  audit(event: { publicationId: string; result: 'started' | 'failed' | 'published'; payload: PublicationPayload; actor: string; at: string; error?: string }): Promise<void>;
}

export async function publishAtomically(store: PublicationStore, payload: PublicationPayload, actor: string, now = () => new Date().toISOString()) {
  const existing = await store.findIndex('assessment', payload.code) ?? await store.findIndex('teaching', payload.code);
  if (existing) throw new Error('代碼已發布或停用，不能重新指派：' + payload.code);
  if (await store.hasVersion(payload.kind, payload.versionId)) throw new Error('發布版本已存在，請建立新版本。');
  const publicationId = crypto.randomUUID();
  const at = now();
  await store.audit({ publicationId, result: 'started', payload, actor, at });
  try {
    await store.writeImmutable(payload);
    await store.verifyImmutable(payload);
    const row = { kind: payload.kind, code: payload.code, active: true, versionId: payload.versionId, publishedAt: at, sha256: payload.sha256 };
    await store.activate(row);
    await store.audit({ publicationId, result: 'published', payload, actor, at });
    return row;
  } catch (error) {
    await store.audit({ publicationId, result: 'failed', payload, actor, at, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

export async function setPublicationActive(store: PublicationStore, kind: PublicationKind, code: string, active: boolean) {
  const current = await store.findIndex(kind, code);
  if (!current) throw new Error('找不到已發布代碼：' + code);
  if (current.active === active) return current;
  const next = { ...current, active };
  await store.activate(next);
  return next;
}
