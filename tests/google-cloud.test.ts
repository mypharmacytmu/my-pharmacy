import { afterEach, describe, expect, test, vi } from 'vitest';
import { blankBank } from '../src/case-bank/model';
import { hasGoogleResourceIds, validateGoogleBootstrapConfig, validateGoogleCloudConfig } from '../src/google/config';
import { fetchGoogle, GoogleApiError } from '../src/google/http';
import { inspectLegacyMigration } from '../src/google/migration';
import { publishAtomically, setPublicationActive, type PublicationIndexRow, type PublicationPayload, type PublicationStore } from '../src/google/publication';
import { headersFor, privateSheetSchema, publicSheetSchema, validateSchemaDefinitions } from '../src/google/schema';
import { publishDriveImage } from '../src/google/drive';
import { assertImmutableRows, assessmentImageMedicineIds, rollbackNewImagePermissions } from '../src/google/google-publication-store';
import { setGoogleSession } from '../src/google/session';
import { createGoogleTestResources } from '../src/google/resource-setup';
import { teacherOAuthScopes } from '../src/google/auth';

afterEach(() => { vi.restoreAllMocks(); setGoogleSession(undefined); });

test('teacher OAuth stays file-scoped and never requests global Drive or all-spreadsheets access', () => {
  expect(teacherOAuthScopes.split(' ')).toEqual(['openid', 'email', 'https://www.googleapis.com/auth/drive.file']);
  expect(teacherOAuthScopes).not.toContain('https://www.googleapis.com/auth/drive ');
  expect(teacherOAuthScopes).not.toContain('https://www.googleapis.com/auth/spreadsheets');
});

test('private and public schemas have stable keys and never expose draft tables publicly', () => {
  expect(() => validateSchemaDefinitions(privateSheetSchema)).not.toThrow();
  expect(() => validateSchemaDefinitions(publicSheetSchema)).not.toThrow();
  expect(publicSheetSchema.map(({ title }) => title)).not.toContain('case_revisions');
  expect(publicSheetSchema.map(({ title }) => title)).not.toContain('import_audit');
  expect(privateSheetSchema.some(({ title }) => title === 'medicine_images')).toBe(true);
  expect(privateSheetSchema.some(({ title }) => title === 'backup_index')).toBe(true);
});

test('public config rejects secrets and requires separate private/public spreadsheets', () => {
  const base = { schemaVersion: 1, oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk',
    privateSpreadsheetId: 'private_12345', publicSpreadsheetId: 'public_123456', imageFolderId: 'images_123456',
    backupFolderId: 'backups_12345', teacherAllowlist: ['Teacher@Example.edu'] };
  expect(validateGoogleCloudConfig(base).teacherAllowlist).toEqual(['teacher@example.edu']);
  expect(() => validateGoogleCloudConfig({ ...base, publicSpreadsheetId: base.privateSpreadsheetId })).toThrow('Google 設定未完成');
  expect(() => validateGoogleCloudConfig({ ...base, backupFolderId: base.imageFolderId })).toThrow('Google 設定未完成');
  expect(() => validateGoogleCloudConfig({ ...base, clientSecret: 'must-not-ship' })).toThrow('不得包含');
});

test('test bootstrap config can omit resource IDs until Picker or app creation completes', () => {
  const bootstrap = validateGoogleBootstrapConfig({ schemaVersion: 2, environment: 'test', googleProjectNumber: '123456789012',
    oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk', teacherAllowlist: ['Teacher@Example.edu'],
    privateSpreadsheetId: '', publicSpreadsheetId: '', imageFolderId: '', backupFolderId: '' });
  expect(bootstrap.environment).toBe('test');
  expect(hasGoogleResourceIds(bootstrap)).toBe(false);
  expect(() => validateGoogleCloudConfig(bootstrap)).toThrow('尚未指定');
});

test('resource initializer is hard-blocked outside an explicit schema v2 test environment', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  const production = validateGoogleCloudConfig({ schemaVersion: 1, oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk',
    privateSpreadsheetId: 'private_12345', publicSpreadsheetId: 'public_123456', imageFolderId: 'images_123456',
    backupFolderId: 'backups_12345', teacherAllowlist: ['teacher@example.edu'] });
  await expect(createGoogleTestResources(production, 'token')).rejects.toThrow('只允許');
  expect(fetch).not.toHaveBeenCalled();
});

test('test initializer creates private resources, writes both schemas, and only publishes the public sheet', async () => {
  const ids = ['container_12345', 'private_12345', 'public_123456', 'images_123456', 'backups_12345'];
  let created = 0;
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/drive/v3/files?') && init?.method === 'POST') return json({ id: ids[created], name: `resource-${created}`, mimeType: created++ < 1 ? 'application/vnd.google-apps.folder' : '' });
    if (url.includes('/permissions?')) return json({ id: 'public-reader' });
    if (url.includes('fields=sheets.properties')) return json({ sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] });
    if (url.endsWith(':batchUpdate') || url.includes('/values:batchUpdate?')) return json({});
    if (url.includes('/values:batchGet?')) {
      const definitions = url.includes(encodeURIComponent('private_12345')) ? privateSheetSchema : publicSheetSchema;
      return json({ valueRanges: definitions.map((definition) => ({ range: `${definition.title}!A1:Z1`, values: [headersFor(definition)] })) });
    }
    throw new Error('Unexpected Google mock request: ' + url);
  });
  const config = validateGoogleBootstrapConfig({ schemaVersion: 2, environment: 'test', googleProjectNumber: '123456789012',
    oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk', teacherAllowlist: ['teacher@example.edu'] });
  await expect(createGoogleTestResources(config, 'token')).resolves.toMatchObject({
    containerFolderId: ids[0], privateSpreadsheetId: ids[1], publicSpreadsheetId: ids[2], imageFolderId: ids[3], backupFolderId: ids[4],
  });
  const permissionCalls = fetch.mock.calls.filter(([input]) => String(input).includes('/permissions?'));
  expect(permissionCalls).toHaveLength(1);
  expect(String(permissionCalls[0][0])).toContain(ids[2]);
});

test('429 retries use backoff and eventually return a successful response', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 429 }))
    .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
  const delays: number[] = [];
  const response = await fetchGoogle('https://sheets.googleapis.com/test', {}, { attempts: 2, baseDelayMs: 1, sleep: async (ms) => { delays.push(ms); } });
  expect(await response.json()).toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(delays).toHaveLength(1);
});

test('non-retryable Google errors remain understandable', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error":{"message":"API key blocked"}}', {
    status: 403, headers: { 'content-type': 'application/json' },
  }));
  await expect(fetchGoogle('https://sheets.googleapis.com/test')).rejects.toEqual(expect.objectContaining<Partial<GoogleApiError>>({ status: 403, message: 'API key blocked' }));
});

test('image publication verifies anonymous image readability before returning a URL', async () => {
  const config = validateGoogleCloudConfig({ schemaVersion: 1, oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk',
    privateSpreadsheetId: 'private_12345', publicSpreadsheetId: 'public_123456', imageFolderId: 'images_123456',
    backupFolderId: 'backups_12345', teacherAllowlist: ['teacher@example.edu'] });
  setGoogleSession({ config, accessToken: 'token', email: 'teacher@example.edu', expiresAt: Date.now() + 60_000 });
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('{"permissions":[]}', { status: 200, headers: { 'content-type': 'application/json' } }))
    .mockResolvedValueOnce(new Response('{"id":"permission"}', { status: 200, headers: { 'content-type': 'application/json' } }))
    .mockResolvedValueOnce(new Response('not an image', { status: 200, headers: { 'content-type': 'text/html' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(publishDriveImage('file123456')).rejects.toThrow('讀回檢查失敗');
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(String(fetch.mock.calls[3][0])).toContain('/permissions/permission');
  expect(fetch.mock.calls[3][1]).toMatchObject({ method: 'DELETE' });
});

test('image publication reuses an existing public permission without creating or revoking it', async () => {
  const config = validateGoogleCloudConfig({ schemaVersion: 1, oauthClientId: 'fixture.apps.googleusercontent.com', apiKey: 'abcdefghijk',
    privateSpreadsheetId: 'private_12345', publicSpreadsheetId: 'public_123456', imageFolderId: 'images_123456',
    backupFolderId: 'backups_12345', teacherAllowlist: ['teacher@example.edu'] });
  setGoogleSession({ config, accessToken: 'token', email: 'teacher@example.edu', expiresAt: Date.now() + 60_000 });
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('{"permissions":[{"id":"shared","type":"anyone","role":"reader"}]}', { status: 200 }))
    .mockResolvedValueOnce(new Response('image', { status: 200, headers: { 'content-type': 'image/webp' } }));
  await expect(publishDriveImage('file123456')).resolves.toMatchObject({ permissionId: 'shared', created: false });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('publication rollback only revokes newly-created permissions that no historical version references', async () => {
  const revoke = vi.fn(async () => true);
  await rollbackNewImagePermissions([
    { fileId: 'new-unused', permissionId: 'p1', publishedUrl: 'https://images/unused', created: true },
    { fileId: 'new-used', permissionId: 'p2', publishedUrl: 'https://images/used', created: true },
    { fileId: 'old-unused', permissionId: 'p3', publishedUrl: 'https://images/old', created: false },
  ], async (url) => url.endsWith('/used'), revoke);
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(revoke).toHaveBeenCalledWith('new-unused', 'p1');
});

test('assessment image publication only considers medicines actually referenced by rack placements', () => {
  const result = { publication: { edition: { pharmacy: { racks: [
    { rackId: 'RX-01', placements: [{ slotIndex: 0, medicineId: 'USED', selectable: true }] },
  ] } } } } as unknown as Parameters<typeof assessmentImageMedicineIds>[0];
  expect([...assessmentImageMedicineIds(result)]).toEqual(['USED']);
});

class MemoryPublicationStore implements PublicationStore {
  index: PublicationIndexRow[] = [];
  versions = new Set<string>();
  audits: string[] = [];
  failVerify = false;
  async findIndex(kind: PublicationIndexRow['kind'], code: string) { return [...this.index].reverse().find((row) => row.kind === kind && row.code === code); }
  async hasVersion(_kind: PublicationIndexRow['kind'], versionId: string) { return this.versions.has(versionId); }
  async writeImmutable(payload: PublicationPayload) { this.versions.add(payload.versionId); }
  async verifyImmutable() { if (this.failVerify) throw new Error('read-back failed'); }
  async activate(row: PublicationIndexRow) { this.index.push(row); }
  async audit(event: Parameters<PublicationStore['audit']>[0]) { this.audits.push(event.result); }
}
const payload: PublicationPayload = { kind: 'assessment', code: 'CLASS1', versionId: 'class-v1', sha256: 'abc', immutableRows: {} };

describe('two-phase publication', () => {
  test('read-back verification checks every immutable row, not only the version header', () => {
    const complete: PublicationPayload = { kind: 'teaching', code: 'LESSON1', versionId: 'lesson-v1', sha256: 'digest', immutableRows: {
      teaching_versions: [['lesson-v1', 'Lesson', '2026-12-03T00:00:00.000Z', 'digest']],
      teaching_medicines: [['lesson-v1', 0, 'Aspirin', '100 mg', 'tablet', '', '', '', '', '', '', '', '']],
    } };
    const tables = new Map([
      ['teaching_versions', [{ version_id: 'lesson-v1', title: 'Lesson', published_at: '2026-12-03T00:00:00.000Z', sha256: 'digest' }]],
      ['teaching_medicines', [{ version_id: 'lesson-v1', position: 0, generic_name: 'Aspirin', strength: '100 mg', dosage_form_id: 'tablet', brand: '', category: '', indication: '', classification: '', template: '', image_url: '', crop_json: '', palette_json: '' }]],
    ]);
    expect(() => assertImmutableRows(complete, tables)).not.toThrow();
    tables.set('teaching_medicines', []);
    expect(() => assertImmutableRows(complete, tables)).toThrow('讀回驗證失敗（teaching_medicines）');
  });
  test('does not activate an incomplete version', async () => {
    const store = new MemoryPublicationStore(); store.failVerify = true;
    await expect(publishAtomically(store, payload, 'teacher@example.edu')).rejects.toThrow('read-back failed');
    expect(store.index).toEqual([]);
    expect(store.audits).toEqual(['started', 'failed']);
  });
  test('activates only after verification and preserves version when disabling', async () => {
    const store = new MemoryPublicationStore();
    const published = await publishAtomically(store, payload, 'teacher@example.edu', () => '2026-12-03T00:00:00.000Z');
    expect(published.active).toBe(true);
    const disabled = await setPublicationActive(store, 'assessment', payload.code, false);
    expect(disabled).toMatchObject({ active: false, versionId: payload.versionId });
    expect(store.index).toHaveLength(2);
  });
  test('blocks code reuse across teaching and assessment', async () => {
    const store = new MemoryPublicationStore();
    store.index.push({ kind: 'teaching', code: payload.code, active: false, versionId: 'old', publishedAt: '', sha256: '' });
    await expect(publishAtomically(store, payload, 'teacher@example.edu')).rejects.toThrow('不能重新指派');
  });
});

test('IndexedDB migration preview never overwrites conflicts', () => {
  const now = '2026-12-03T00:00:00.000Z';
  const first = { id: 'MED1', genericName: 'A', strength: '1 mg', dosageFormId: 'tablet' };
  const incoming = { ...first, strength: '2 mg' };
  const preview = inspectLegacyMigration(
    { bank: { ...blankBank, updatedAt: now, medicines: [first] }, teaching: { catalog: [], themes: [] } },
    { bank: { ...blankBank, updatedAt: now, medicines: [incoming] } },
  );
  expect(preview.canCommit).toBe(false);
  expect(preview.conflicts).toEqual([{ kind: 'medicine', id: 'MED1', reason: expect.stringContaining('必須由教師選擇') }]);
});
