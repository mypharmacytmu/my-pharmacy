import { blankBank, type Bank } from './model';
import { googleSession } from '../google/session';
import { readCloudBank, saveCloudBank } from '../google/private-bank';

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('my-pharmacy-case-bank-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readBank(): Promise<Bank> {
  if (googleSession()) return readCloudBank();
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('drafts').objectStore('drafts').get('bank');
      request.onsuccess = () => {
        const stored = request.result as Bank | undefined;
        // Older browser backups may contain assessment composition drafts.
        // They are not loaded into the new publish-only assessment workflow.
        if (!stored) { resolve(blankBank); return; }
        const { slotDesigns: _legacySlotDesigns, ...current } = stored as Bank & { slotDesigns?: unknown };
        resolve({ ...current, assessments: [] });
      };
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function saveBank(next: Bank, expectedUpdatedAt: string) {
  if (googleSession()) return saveCloudBank(next, expectedUpdatedAt);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite');
      const store = transaction.objectStore('drafts');
      const read = store.get('bank');
      let conflict = false;
      read.onsuccess = () => {
        if ((read.result?.updatedAt ?? '') !== expectedUpdatedAt) {
          conflict = true;
          transaction.abort();
        } else store.put(next, 'bank');
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(conflict ? new Error('草稿已在另一個分頁更新。請重新整理再操作。') : transaction.error);
    });
  } finally { db.close(); }
}
