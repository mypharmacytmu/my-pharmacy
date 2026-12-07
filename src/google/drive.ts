import { decodeImage, maxImageBytes, maxImageSide, matchesImageType } from '../images';
import { fetchGoogle } from './http';
import { googleSession } from './session';
import { readMedicineImageRecords } from './case-images';

export interface DriveMedicineImageFile {
  id: string; name: string; mimeType: string; size?: string; modifiedTime?: string;
  imageMediaMetadata?: { width?: number; height?: number };
}
export interface MedicineImageSyncIssue { fileName: string; reason: string }
export interface MedicineImageSyncResult {
  linked: { medicineId: string; fileName: string }[];
  unchanged: { medicineId: string; fileName: string }[];
  issues: MedicineImageSyncIssue[];
}

const supportedImageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const imageNamePattern = /^case-(.+)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.([^.]+))?$/i;

export function matchDriveMedicineImages(files: readonly DriveMedicineImageFile[], medicineIds: ReadonlySet<string>) {
  const latest = new Map<string, DriveMedicineImageFile>();
  const issues: MedicineImageSyncIssue[] = [];
  const candidates = new Map<string, DriveMedicineImageFile[]>();
  for (const file of files) {
    if (!String(file.mimeType).startsWith('image/')) { issues.push({ fileName: file.name, reason: `不是圖片檔（${file.mimeType || 'MIME type 空白'}）` }); continue; }
    const match = imageNamePattern.exec(file.name);
    if (!match) { issues.push({ fileName: file.name, reason: '檔名不符合 case-{medicine_id}-{UUID}[.副檔名]' }); continue; }
    const medicineId = match[1];
    if (!medicineIds.has(medicineId)) { issues.push({ fileName: file.name, reason: `找不到有效 medicine_id：${medicineId}` }); continue; }
    if (!supportedImageTypes.has(file.mimeType)) { issues.push({ fileName: file.name, reason: `不支援的圖片格式：${file.mimeType}` }); continue; }
    const size = Number(file.size ?? 0);
    if (!Number.isFinite(size) || size <= 0 || size > maxImageBytes) { issues.push({ fileName: file.name, reason: '圖片大小必須大於 0 且不超過 5 MB' }); continue; }
    candidates.set(medicineId, [...(candidates.get(medicineId) ?? []), file]);
  }
  for (const [medicineId, items] of candidates) {
    const ordered = [...items].sort((a, b) => String(b.modifiedTime ?? '').localeCompare(String(a.modifiedTime ?? '')) || b.id.localeCompare(a.id));
    latest.set(medicineId, ordered[0]);
    for (const old of ordered.slice(1)) issues.push({ fileName: old.name, reason: `同藥品有較新圖片；目前採用 ${ordered[0].name}` });
  }
  return { latest, issues };
}

async function listImageFolderFiles(folderId: string, accessToken: string, signal?: AbortSignal) {
  const files: DriveMedicineImageFile[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: `'${folderId.replaceAll("'", "\\'")}' in parents and trashed = false`,
      pageSize: '1000', orderBy: 'modifiedTime desc',
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,imageMediaMetadata(width,height))',
      spaces: 'drive', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files?${params}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    }, { signal });
    const page = await response.json() as { files?: DriveMedicineImageFile[]; nextPageToken?: string };
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

async function validateDriveImageFile(file: DriveMedicineImageFile, accessToken: string, signal?: AbortSignal) {
  const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, {
    headers: { authorization: `Bearer ${accessToken}` },
  }, { signal });
  const blob = await response.blob();
  if (blob.size > maxImageBytes || !supportedImageTypes.has(blob.type) || !(await matchesImageType(blob)))
    throw new Error('圖片內容格式與檔案大小不符合 PNG、JPEG、WebP／5 MB 限制');
  const localUrl = URL.createObjectURL(blob);
  try {
    const image = await decodeImage(localUrl);
    if (Math.max(image.naturalWidth, image.naturalHeight) > maxImageSide) throw new Error('圖片最長邊不可超過 2048 px');
    return { blob, width: image.naturalWidth, height: image.naturalHeight };
  } finally { URL.revokeObjectURL(localUrl); }
}

/** Scan one configured Drive folder and append current medicine_id associations. Old Drive files and rows remain intact. */
export async function syncMedicineImagesFromDrive(medicines: readonly { id: string }[], signal?: AbortSignal): Promise<MedicineImageSyncResult> {
  const session = sessionOrThrow();
  const files = await listImageFolderFiles(session.config.imageFolderId, session.accessToken, signal);
  const matched = matchDriveMedicineImages(files, new Set(medicines.map(({ id }) => id)));
  const current = await readMedicineImageRecords(signal);
  const result: MedicineImageSyncResult = { linked: [], unchanged: [], issues: [...matched.issues] };
  const { SheetsClient } = await import('./sheets');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const updates: (readonly (string | number | boolean)[])[] = [];
  for (const [medicineId, file] of matched.latest) {
    if (current.get(medicineId)?.fileId === file.id && current.get(medicineId)?.status !== 'removed') {
      result.unchanged.push({ medicineId, fileName: file.name });
      continue;
    }
    try {
      const verified = await validateDriveImageFile(file, session.accessToken, signal);
      const draftUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`;
      updates.push([crypto.randomUUID(), medicineId, file.id, verified.blob.type, verified.blob.size, verified.width, verified.height, draftUrl, '', '', 'draft']);
      result.linked.push({ medicineId, fileName: file.name });
    } catch (error) {
      result.issues.push({ fileName: file.name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (updates.length) {
    await client.append('medicine_images!A:K', updates);
    const verified = await readMedicineImageRecords(signal);
    for (const row of result.linked) if (verified.get(row.medicineId)?.fileId !== matched.latest.get(row.medicineId)?.id) {
      throw new Error(`圖片關聯讀回驗證失敗：${row.medicineId}。請重新同步；舊圖片檔案未刪除。`);
    }
  }
  return result;
}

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
