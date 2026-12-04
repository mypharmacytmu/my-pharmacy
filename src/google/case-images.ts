import { fetchGoogle } from './http';
import { googleSession } from './session';
import { SheetsClient } from './sheets';

export interface MedicineImageRecord {
  imageId: string;
  medicineId: string;
  fileId: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  draftUrl: string;
  publishedUrl: string;
  permissionCheckedAt: string;
  status: 'draft' | 'published' | 'removed';
  rowNumber: number;
}

const sessionOrThrow = () => {
  const session = googleSession();
  if (!session) throw new Error('案例藥品圖片操作前必須登入教師 Google 帳號。');
  return session;
};

function parseRows(values: unknown[][] = []): MedicineImageRecord[] {
  return values.slice(1).flatMap((row, index) => {
    const [imageId, medicineId, fileId, mimeType, byteSize, width, height, draftUrl, publishedUrl, permissionCheckedAt, rawStatus] = row;
    const status = String(rawStatus ?? 'draft');
    if (!imageId || !medicineId || !['draft', 'published', 'removed'].includes(status)) return [];
    return [{
      imageId: String(imageId), medicineId: String(medicineId), fileId: String(fileId ?? ''), mimeType: String(mimeType ?? ''),
      byteSize: Number(byteSize) || 0, width: Number(width) || 0, height: Number(height) || 0,
      draftUrl: String(draftUrl ?? ''), publishedUrl: String(publishedUrl ?? ''), permissionCheckedAt: String(permissionCheckedAt ?? ''),
      status: status as MedicineImageRecord['status'], rowNumber: index + 2,
    }];
  });
}

export async function readMedicineImageRecords(signal?: AbortSignal) {
  const session = sessionOrThrow();
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const result = await client.batchGet(['medicine_images!A:K'], signal);
  const records = parseRows(result.valueRanges?.[0]?.values as unknown[][] | undefined);
  const current = new Map<string, MedicineImageRecord>();
  for (const record of records) current.set(record.medicineId, record);
  return current;
}

export async function loadPrivateMedicineImage(fileId: string, signal?: AbortSignal) {
  const session = sessionOrThrow();
  const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    signal, headers: { authorization: `Bearer ${session.accessToken}` },
  });
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error('Drive 草稿檔案不是可預覽的圖片。');
  return blob;
}

export async function removeTrackedMedicineImage(medicineId: string, expectedImageId?: string) {
  const session = sessionOrThrow();
  const current = (await readMedicineImageRecords()).get(medicineId)?.imageId;
  if (current !== expectedImageId) throw new Error('此藥品圖片已由另一位教師更新；請重新載入後比較，未移除任何關聯。');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  await client.append('medicine_images!A:K', [[crypto.randomUUID(), medicineId, '', '', 0, 0, 0, '', '', '', 'removed']]);
}

export async function markMedicineImagePublished(record: MedicineImageRecord, publishedUrl: string, checkedAt: string) {
  const session = sessionOrThrow();
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  await client.batchUpdate([{
    range: `medicine_images!I${record.rowNumber}:K${record.rowNumber}`,
    values: [[publishedUrl, checkedAt, 'published']],
  }]);
}
