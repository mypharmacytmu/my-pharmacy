import type { Bank } from '../case-bank/model';
import { uploadDriveFile } from './drive';
import { googleSession } from './session';
import { SheetsClient } from './sheets';

export async function createDriveBackup(bank: Bank, kind: 'manual' | 'before-import' | 'before-publish' = 'manual') {
  const session = googleSession();
  if (!session) throw new Error('建立團隊備份前必須登入教師帳號。');
  const createdAt = new Date().toISOString();
  const content = { schemaVersion: 1, kind, createdAt, createdBy: session.email, bank };
  const blob = new Blob([JSON.stringify(content, null, 2) + '\n'], { type: 'application/json' });
  const file = await uploadDriveFile(blob, `my-pharmacy-${kind}-${createdAt.replace(/[:.]/g, '-')}.json`, session.config.backupFolderId);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())))
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  await client.append('backup_index!A:G', [[crypto.randomUUID(), file.id, 'json', digest, createdAt, session.email, 'complete']]);
  return { fileId: file.id, createdAt, sha256: digest };
}

export function inspectDriveBackup(raw: unknown) {
  const value = raw as { schemaVersion?: number; createdAt?: string; createdBy?: string; bank?: Bank };
  if (value?.schemaVersion !== 1 || !value.bank || value.bank.schemaVersion !== 1 ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) throw new Error('Google Drive 備份格式不正確。');
  return value as { schemaVersion: 1; createdAt: string; createdBy: string; bank: Bank };
}
