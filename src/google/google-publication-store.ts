import type { ReturnTypeOfPrepareAssessment } from './publication-converter';
import { googleSession } from './session';
import { PublicSheetsRepository } from './published';
import { headersFor, publicSheetSchema } from './schema';
import { SheetsClient } from './sheets';
import { publishAtomically, type PublicationIndexRow, type PublicationPayload, type PublicationStore } from './publication';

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
}

export async function publishPreparedAssessment(result: ReturnTypeOfPrepareAssessment, actor: string) {
  const { assessmentPublicationPayload } = await import('./publication-converter');
  const payload = await assessmentPublicationPayload(result);
  return publishAtomically(new GooglePublicationStore(), payload, actor);
}
