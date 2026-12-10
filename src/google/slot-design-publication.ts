import { c05Positions } from '../c05';
import { slots } from '../model';
import type { Bank, SlotDesign } from '../case-bank/model';
import type { MedicineReference } from '../simulation/model';
import { googleSession } from './session';
import { clearPublicSheetsCache, PublicSheetsRepository } from './published';
import { SheetsClient } from './sheets';
import { readMedicineImageRecords, markMedicineImagePublished, type MedicineImageRecord } from './case-images';
import { publishDriveImage, revokePublishedImage } from './drive';
import { GooglePublicationStore, rollbackNewImagePermissions, type NewImageGrant } from './google-publication-store';

export interface PreparedSlotDesign {
  code: string;
  versionId: string;
  publishedAt: string;
  sha256: string;
  medicines: MedicineReference[];
  racks: SlotDesign['racks'];
}

const digest = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))]
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');

export async function prepareSlotDesign(design: SlotDesign, bank: Bank): Promise<PreparedSlotDesign> {
  const code = design.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('組卷編號需為 6 位英數字，例如 DEMO32。');
  const rackIds = new Set<string>(c05Positions.map(({ id }) => id));
  const medicineById = new Map(bank.medicines.map((medicine) => [medicine.id, medicine]));
  const used = new Set<string>();
  const racks = design.racks.map((rack) => {
    if (!rackIds.has(rack.rackId)) throw new Error(`找不到 C-05 藥架：${rack.rackId}`);
    const slotIds = new Set<number>();
    const placements = rack.placements.map((placement) => {
      if (!Number.isSafeInteger(placement.slotIndex) || placement.slotIndex < 0 || placement.slotIndex >= slots.length)
        throw new Error(`${rack.rackId} 格位編號無效：${placement.slotIndex + 1}`);
      if (slotIds.has(placement.slotIndex)) throw new Error(`${rack.rackId} 第 ${placement.slotIndex + 1} 格重複。`);
      slotIds.add(placement.slotIndex);
      const medicine = medicineById.get(placement.medicineId);
      if (!medicine) throw new Error(`找不到藥品 ID：${placement.medicineId}`);
      used.add(medicine.id);
      return { slotIndex: placement.slotIndex, medicineId: medicine.id, selectable: Boolean(placement.selectable) };
    });
    return { rackId: rack.rackId, placements };
  }).filter(({ placements }) => placements.length > 0);
  if (!racks.length) throw new Error('至少設定一個藥品格位後才能發布。');
  const medicines = [...used].sort().map((id) => medicineById.get(id)!);
  const content = { code, medicines, racks };
  const sha256 = await digest(content);
  return { ...content, sha256, versionId: `slots-${code.toLowerCase()}-${sha256.slice(0, 16)}`, publishedAt: new Date().toISOString() };
}

export async function publishSlotDesign(design: SlotDesign, bank: Bank, actor?: string) {
  const session = googleSession();
  if (!session) throw new Error('發布格位前必須以有權限的教師 Google 帳號登入。');
  let prepared = await prepareSlotDesign(design, bank);
  const publicClient = new SheetsClient(session.config.publicSpreadsheetId, { accessToken: session.accessToken });
  const privateClient = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const repository = new PublicSheetsRepository(session.config, publicClient);
  const publicationId = crypto.randomUUID();
  const publishedAt = new Date().toISOString();
  const audit = async (result: 'started' | 'failed' | 'published', error = '') => privateClient.append('publication_audit!A:J', [[
    publicationId, 'slot_design', prepared.code, prepared.versionId, prepared.code, result, prepared.sha256,
    actor ?? session.email, publishedAt, JSON.stringify(error ? { error } : {}),
  ]]);
  await audit('started');
  const grants: NewImageGrant[] = [];
  const publishedRecords: { record: MedicineImageRecord; url: string }[] = [];
  const publicationStore = new GooglePublicationStore();
  try {
    const records = await readMedicineImageRecords();
    const imageUrls = new Map<string, string>();
    for (const medicine of prepared.medicines) {
      const record = records.get(medicine.id);
      if (!record?.fileId || record.status === 'removed') continue;
      const grant = await publishDriveImage(record.fileId);
      grants.push({ fileId: record.fileId, ...grant });
      imageUrls.set(medicine.id, grant.publishedUrl);
      publishedRecords.push({ record, url: grant.publishedUrl });
    }
    if (imageUrls.size) {
      const medicines = prepared.medicines.map((medicine) => ({ ...medicine,
        ...(imageUrls.has(medicine.id) && { image: imageUrls.get(medicine.id) }) }));
      const content = { code: prepared.code, medicines, racks: prepared.racks };
      const sha256 = await digest(content);
      prepared = { ...content, sha256, versionId: `slots-${prepared.code.toLowerCase()}-${sha256.slice(0, 16)}`, publishedAt };
    }
    const existing = await repository.readSlotDesignVersion(prepared.versionId);
    if (existing && JSON.stringify({ code: existing.code, medicines: existing.medicines, racks: existing.racks }) !==
        JSON.stringify({ code: prepared.code, medicines: prepared.medicines, racks: prepared.racks }))
      throw new Error('相同格位版本 ID 已存在不同內容，未切換目前版本。');
    if (!existing) {
      await publicClient.append('slot_design_versions!A:F', [[prepared.versionId, prepared.code, publishedAt, prepared.sha256,
        JSON.stringify(prepared.medicines), JSON.stringify(prepared.racks)]]);
      repository.clearPageCache();
    }
    const verified = await repository.readSlotDesignVersion(prepared.versionId);
    if (!verified || verified.sha256 !== prepared.sha256) throw new Error('格位發布資料讀回驗證失敗，學生端尚未切換版本。');
    const index = (await repository.readAll()).get('publication_index') ?? [];
    const current = [...index].reverse().find((row) => String(row.content_type) === 'slot_design' && String(row.code) === prepared.code);
    if (current && String(current.version_id) === prepared.versionId && String(current.sha256) === prepared.sha256) {
      await clearPublicSheetsCache();
      await Promise.allSettled(publishedRecords.map(({ record, url }) => markMedicineImagePublished(record, url, publishedAt)));
      await audit('published');
      return { code: prepared.code, versionId: prepared.versionId, publishedAt, repeated: true };
    }
    await publicClient.append('publication_index!A:F', [['slot_design', prepared.code, true, prepared.versionId, publishedAt, prepared.sha256]]);
    repository.clearPageCache();
    await clearPublicSheetsCache();
    const active = await repository.currentSlotDesign(prepared.code);
    if (!active || active.versionId !== prepared.versionId || active.sha256 !== prepared.sha256)
      throw new Error('目前格位指標更新後讀回驗證失敗。');
    await Promise.allSettled(publishedRecords.map(({ record, url }) => markMedicineImagePublished(record, url, publishedAt)));
    await audit('published');
    return { code: prepared.code, versionId: prepared.versionId, publishedAt, repeated: false };
  } catch (error) {
    await rollbackNewImagePermissions(grants, (url) => publicationStore.isPublishedImageReferenced(url),
      (fileId, permissionId) => revokePublishedImage(fileId, permissionId));
    await audit('failed', error instanceof Error ? error.message : String(error));
    throw error;
  }
}
