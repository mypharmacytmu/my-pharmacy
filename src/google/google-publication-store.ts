import type { ReturnTypeOfPrepareAssessment } from './publication-converter';
import { googleSession } from './session';
import { PublicSheetsRepository } from './published';
import { headersFor, publicSheetSchema } from './schema';
import { SheetsClient } from './sheets';
import { publishAtomically, type PublicationIndexRow, type PublicationPayload, type PublicationStore } from './publication';
import { markMedicineImagePublished, readMedicineImageRecords, type MedicineImageRecord } from './case-images';
import { publishDriveImage, revokePublishedImage } from './drive';

type PublishedRow = Record<string, string | number | boolean>;

export function assertImmutableRows(payload: PublicationPayload, tables: ReadonlyMap<string, PublishedRow[]>) {
  for (const [sheet, expectedRows] of Object.entries(payload.immutableRows)) {
    const definition = publicSheetSchema.find(({ title }) => title === sheet);
    if (!definition) throw new Error(`公開版本含未定義的工作表：${sheet}`);
    const headers = headersFor(definition);
    const actualRows = (tables.get(sheet) ?? [])
      .filter((row) => String(row.version_id ?? '') === payload.versionId)
      .map((row) => headers.map((header) => row[header] ?? ''));
    const normalizedExpected = expectedRows.map((row) => headers.map((_header, index) => {
      const cell = row[index];
      return typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean' ? cell : String(cell ?? '');
    }));
    if (JSON.stringify(actualRows) !== JSON.stringify(normalizedExpected)) {
      throw new Error(`公開版本寫入後讀回驗證失敗（${sheet}）；代碼索引尚未切換。`);
    }
  }
}

export class GooglePublicationStore implements PublicationStore {
  private readonly publicClient: SheetsClient;
  private readonly privateClient: SheetsClient;
  private readonly repository: PublicSheetsRepository;
  constructor() {
    const session = googleSession();
    if (!session) throw new Error('發布前必須以教師 Google 帳號登入。');
    this.publicClient = new SheetsClient(session.config.publicSpreadsheetId, { accessToken: session.accessToken });
    this.privateClient = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
    this.repository = new PublicSheetsRepository(session.config, this.publicClient);
  }
  async findIndex(kind: PublicationIndexRow['kind'], code: string) {
    const rows = (await this.repository.readAll()).get('publication_index') ?? [];
    const row = [...rows].reverse().find((item) => item.content_type === kind && item.code === code);
    return row ? { kind, code, active: row.active === true || row.active === 'TRUE', versionId: String(row.version_id), publishedAt: String(row.published_at), sha256: String(row.sha256) } : undefined;
  }
  async hasVersion(kind: PublicationIndexRow['kind'], versionId: string) {
    const table = kind === 'assessment' ? 'assessment_versions' : 'teaching_versions';
    return ((await this.repository.readAll()).get(table) ?? []).some((row) => row.version_id === versionId);
  }
  async writeImmutable(payload: PublicationPayload) {
    for (const [sheet, rows] of Object.entries(payload.immutableRows)) if (rows.length) {
      const values = rows.map((row) => row.map((cell) => typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean' ? cell : String(cell ?? '')));
      await this.publicClient.append(`${sheet}!A:Z`, values);
    }
    this.repository.clearPageCache();
  }
  async verifyImmutable(payload: PublicationPayload) {
    this.repository.clearPageCache();
    assertImmutableRows(payload, await this.repository.readAll());
  }
  async activate(row: PublicationIndexRow) {
    await this.publicClient.append('publication_index!A:F', [[row.kind, row.code, row.active, row.versionId, row.publishedAt, row.sha256]]);
    this.repository.clearPageCache();
  }
  async audit(event: Parameters<PublicationStore['audit']>[0]) {
    await this.privateClient.append('publication_audit!A:J', [[event.publicationId, event.payload.kind, event.payload.code, event.payload.versionId,
      event.payload.code, event.result, event.payload.sha256, event.actor, event.at, JSON.stringify(event.error ? { error: event.error } : {})]]);
  }
  async isPublishedImageReferenced(imageUrl: string) {
    this.repository.clearPageCache();
    const [tables, practice, slotRows] = await Promise.all([
      this.repository.readAll(),
      this.publicClient.batchGet(['personal_practice_medicines!A:I']).then(({ valueRanges }) => valueRanges?.[0]?.values ?? []).catch(() => []),
      this.publicClient.batchGet(['slot_design_versions!A:F']).then(({ valueRanges }) => valueRanges?.[0]?.values ?? []).catch(() => []),
    ]);
    const indexedVersions = new Set((tables.get('publication_index') ?? []).map((row) => String(row.version_id ?? '')));
    const assessmentOrTeaching = ['assessment_medicines', 'teaching_medicines'].some((sheet) =>
      (tables.get(sheet) ?? []).some((row) => indexedVersions.has(String(row.version_id ?? '')) && row.image_url === imageUrl));
    const practiceRows = practice.slice(1);
    const slotsHeader = (slotRows[0] ?? []).map(String);
    const medicinesColumn = slotsHeader.indexOf('medicines_json');
    const versionsColumn = slotsHeader.indexOf('version_id');
    const slotReferences = medicinesColumn >= 0 && versionsColumn >= 0 && slotRows.slice(1).some((row) => {
      if (!indexedVersions.has(String(row[versionsColumn] ?? ''))) return false;
      try {
        const medicines = JSON.parse(String(row[medicinesColumn] ?? '')) as { image?: string }[];
        return medicines.some((medicine) => medicine.image === imageUrl);
      } catch { return false; }
    });
    return assessmentOrTeaching || practiceRows.some((row) => row[8] === imageUrl) || slotReferences;
  }
}

export interface NewImageGrant { fileId: string; permissionId: string; publishedUrl: string; created: boolean }

export function assessmentImageMedicineIds(result: ReturnTypeOfPrepareAssessment) {
  return new Set(result.publication.edition.pharmacy.racks
    .flatMap(({ placements }) => placements.map(({ medicineId }) => medicineId)));
}

export async function rollbackNewImagePermissions(
  grants: readonly NewImageGrant[],
  isReferenced: (publishedUrl: string) => Promise<boolean>,
  revoke: (fileId: string, permissionId: string) => Promise<unknown>,
) {
  await Promise.allSettled(grants.filter(({ created }) => created).map(async ({ fileId, permissionId, publishedUrl }) => {
    if (!(await isReferenced(publishedUrl))) await revoke(fileId, permissionId);
  }));
}

export async function publishPreparedAssessment(result: ReturnTypeOfPrepareAssessment, actor: string) {
  const { assessmentPublicationPayload } = await import('./publication-converter');
  const store = new GooglePublicationStore();
  const records = await readMedicineImageRecords();
  const grants: NewImageGrant[] = [];
  const publishedRecords: { record: MedicineImageRecord; url: string }[] = [];
  const imageUrls = new Map<string, string>();
  const referencedMedicineIds = assessmentImageMedicineIds(result);
  try {
    for (const medicine of result.publication.edition.pharmacy.medicines) {
      if (!referencedMedicineIds.has(medicine.id)) continue;
      const record = records.get(medicine.id);
      if (!record?.fileId || record.status === 'removed') continue;
      const grant = await publishDriveImage(record.fileId);
      grants.push({ fileId: record.fileId, ...grant });
      imageUrls.set(medicine.id, grant.publishedUrl);
      publishedRecords.push({ record, url: grant.publishedUrl });
    }
    const payload = await assessmentPublicationPayload(result, imageUrls);
    const publication = await publishAtomically(store, payload, actor);
    const checkedAt = new Date().toISOString();
    await Promise.allSettled(publishedRecords.map(({ record, url }) => markMedicineImagePublished(record, url, checkedAt)));
    return publication;
  } catch (error) {
    await rollbackNewImagePermissions(grants, (url) => store.isPublishedImageReferenced(url),
      (fileId, permissionId) => revokePublishedImage(fileId, permissionId));
    throw error;
  }
}
