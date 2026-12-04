import { decodeImage, maxImageBytes, maxImageSide, matchesImageType } from '../images';
import { fetchGoogle } from './http';
import { googleSession } from './session';
import { readMedicineImageRecords } from './case-images';

function sessionOrThrow() {
  const session = googleSession();
  if (!session) throw new Error('Google Drive 操作前必須登入教師帳號。');
  return session;
}

export async function uploadDriveFile(blob: Blob, name: string, folderId: string, signal?: AbortSignal) {
  const session = sessionOrThrow();
  const boundary = 'my-pharmacy-' + crypto.randomUUID();
  const metadata = JSON.stringify({ name, parents: [folderId] });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${boundary}--`,
  ]);
  const response = await fetchGoogle('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size', {
    method: 'POST', signal, headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': `multipart/related; boundary=${boundary}` }, body,
  });
  return response.json() as Promise<{ id: string; name: string; mimeType: string; size: string }>;
}

export async function uploadDraftMedicineImage(blob: Blob, name: string, signal?: AbortSignal) {
  const session = sessionOrThrow();
  if (blob.size > maxImageBytes || !(await matchesImageType(blob))) throw new Error('藥品圖片必須是 5 MB 以內的 PNG、JPEG 或 WebP。');
  const localUrl = URL.createObjectURL(blob);
  try {
    const image = await decodeImage(localUrl);
    if (Math.max(image.naturalWidth, image.naturalHeight) > maxImageSide) throw new Error('藥品圖片尺寸不可超過 2048 px。');
  } finally { URL.revokeObjectURL(localUrl); }
  const file = await uploadDriveFile(blob, name, session.config.imageFolderId, signal);
  // Files are private by default. Publication is a separate explicit permission change.
  return { ...file, draftUrl: `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media` };
}

export async function uploadTrackedMedicineImage(medicineId: string, blob: Blob, name: string,
  expectedImageId?: string, signal?: AbortSignal) {
  const session = sessionOrThrow();
  const current = (await readMedicineImageRecords(signal)).get(medicineId)?.imageId;
  if (current !== expectedImageId) throw new Error('此藥品圖片已由另一位教師更新；請重新載入後比較，未上傳任何新檔案。');
  const file = await uploadDraftMedicineImage(blob, name, signal);
  const localUrl = URL.createObjectURL(blob);
  let width = 0; let height = 0;
  try { const image = await decodeImage(localUrl); width = image.naturalWidth; height = image.naturalHeight; }
  finally { URL.revokeObjectURL(localUrl); }
  const { SheetsClient } = await import('./sheets');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const imageId = crypto.randomUUID();
  await client.append('medicine_images!A:K', [[imageId, medicineId, file.id, blob.type, blob.size, width, height, file.draftUrl, '', '', 'draft']]);
  return { imageId, ...file, width, height };
}

export async function publishDriveImage(fileId: string, signal?: AbortSignal) {
  const session = sessionOrThrow();
  const endpoint = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`;
  const headers = { authorization: `Bearer ${session.accessToken}` };
  const existing = await fetchGoogle(`${endpoint}?fields=permissions(id,type,role)`, { signal, headers })
    .then((response) => response.json() as Promise<{ permissions?: { id?: string; type?: string; role?: string }[] }>);
  let permissionId = existing.permissions?.find(({ type, role }) => type === 'anyone' && role === 'reader')?.id;
  let created = false;
  if (!permissionId) {
    const response = await fetchGoogle(`${endpoint}?fields=id`, {
      method: 'POST', signal, headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'anyone', role: 'reader', allowFileDiscovery: false }),
    });
    const permission = await response.json() as { id?: string };
    permissionId = permission.id;
    created = true;
  }
  if (!permissionId) throw new Error('圖片公開權限沒有回傳 permission ID；發布索引尚未啟用。');
  const publishedUrl = `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`;
  const check = await fetch(publishedUrl, { method: 'GET', signal, cache: 'no-store' });
  if (!check.ok || !check.headers.get('content-type')?.startsWith('image/')) {
    if (created) await revokePublishedImage(fileId, permissionId, signal).catch(() => false);
    throw new Error('圖片公開權限讀回檢查失敗；發布索引尚未啟用。');
  }
  return { publishedUrl, permissionId, created };
}

export async function revokePublishedImage(fileId: string, permissionId: string, signal?: AbortSignal) {
  const session = sessionOrThrow();
  const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`, {
    method: 'DELETE', signal, headers: { authorization: `Bearer ${session.accessToken}` },
  });
  return response.ok;
}
