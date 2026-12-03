import { fetchGoogle } from './http';
import { headersFor, privateSheetSchema, publicSheetSchema, type SheetDefinition } from './schema';
import { SheetsClient } from './sheets';
import type { GoogleBootstrapConfig, GoogleCloudConfig, GoogleResourceIds } from './config';

const spreadsheetMime = 'application/vnd.google-apps.spreadsheet';
const folderMime = 'application/vnd.google-apps.folder';
type DriveFile = { id: string; name: string; mimeType: string };

export interface CreatedGoogleTestResources extends GoogleResourceIds {
  containerFolderId: string;
}

function authorization(accessToken: string, json = false) {
  return { authorization: `Bearer ${accessToken}`, ...(json && { 'content-type': 'application/json' }) };
}

async function createDriveResource(accessToken: string, name: string, mimeType: string, parent?: string): Promise<DriveFile> {
  const params = new URLSearchParams({ fields: 'id,name,mimeType', ignoreDefaultVisibility: 'true' });
  const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files?${params}`, {
    method: 'POST', headers: authorization(accessToken, true),
    body: JSON.stringify({ name, mimeType, ...(parent && { parents: [parent] }) }),
  });
  return response.json() as Promise<DriveFile>;
}

const quoted = (title: string) => `'${title.replaceAll("'", "''")}'`;
const columnName = (index: number) => {
  let result = '';
  for (let value = index; value > 0; value = Math.floor((value - 1) / 26)) result = String.fromCharCode(65 + ((value - 1) % 26)) + result;
  return result;
};

async function initializeNewSpreadsheet(spreadsheetId: string, definitions: readonly SheetDefinition[], accessToken: string) {
  const metadata = await fetchGoogle(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title)`, {
    headers: authorization(accessToken),
  }).then((response) => response.json() as Promise<{ sheets?: { properties?: { sheetId?: number; title?: string } }[] }>);
  const defaults = (metadata.sheets ?? []).flatMap(({ properties }) => typeof properties?.sheetId === 'number' ? [properties.sheetId] : []);
  if (!defaults.length) throw new Error('新建試算表沒有可初始化的預設工作表。');
  const requests = [
    ...definitions.map(({ title }) => ({ addSheet: { properties: { title } } })),
    ...defaults.map((sheetId) => ({ deleteSheet: { sheetId } })),
  ];
  await fetchGoogle(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST', headers: authorization(accessToken, true), body: JSON.stringify({ requests }),
  });
  const client = new SheetsClient(spreadsheetId, { accessToken });
  await client.batchUpdate(definitions.map((definition) => ({
    range: `${quoted(definition.title)}!A1:${columnName(definition.columns.length)}1`, values: [headersFor(definition)],
  })));
}

async function makePublicReader(fileId: string, accessToken: string) {
  const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=id`, {
    method: 'POST', headers: authorization(accessToken, true),
    body: JSON.stringify({ type: 'anyone', role: 'reader', allowFileDiscovery: false }),
  });
  const permission = await response.json() as { id?: string };
  if (!permission.id) throw new Error('公開測試試算表沒有取得 reader permission ID。');
}

export async function verifySpreadsheetSchema(spreadsheetId: string, definitions: readonly SheetDefinition[], credential: { accessToken?: string; apiKey?: string }) {
  const client = new SheetsClient(spreadsheetId, credential);
  const ranges = definitions.map((definition) => `${quoted(definition.title)}!A1:${columnName(definition.columns.length)}1`);
  const result = await client.batchGet(ranges);
  if (result.valueRanges?.length !== definitions.length) throw new Error('Google 試算表 schema 分頁數量不完整。');
  definitions.forEach((definition, index) => {
    const actual = (result.valueRanges?.[index]?.values?.[0] ?? []).map(String);
    const expected = headersFor(definition);
    if (actual.length !== expected.length || actual.some((value, column) => value !== expected[column]))
      throw new Error(`Google 試算表 ${definition.title} 表頭不符合目前 schema。`);
  });
}

async function verifyPublicSpreadsheetAfterAclUpdate(spreadsheetId: string, definitions: readonly SheetDefinition[], apiKey: string) {
  let lastError: unknown;
  for (const delay of [0, 250, 750, 1_500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await verifySpreadsheetSchema(spreadsheetId, definitions, { apiKey });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('公開 reader 權限尚未生效，請稍後重新驗證。', { cause: lastError });
}

export async function verifyGoogleResourceSchemas(config: GoogleCloudConfig, accessToken: string) {
  await verifySpreadsheetSchema(config.privateSpreadsheetId, privateSheetSchema, { accessToken });
  await verifySpreadsheetSchema(config.publicSpreadsheetId, publicSheetSchema, { apiKey: config.apiKey });
}

export async function createGoogleTestResources(config: GoogleBootstrapConfig, accessToken: string): Promise<CreatedGoogleTestResources> {
  if (config.environment !== 'test' || config.schemaVersion !== 2)
    throw new Error('資源初始化只允許 environment=test 的 schemaVersion 2 測試站。');
  const suffix = new Date().toISOString().replace(/[:.]/g, '-');
  const container = await createDriveResource(accessToken, `My Pharmacy TEST ${suffix}`, folderMime);
  const [master, published, images, backups] = await Promise.all([
    createDriveResource(accessToken, 'TEST - 私人主資料庫', spreadsheetMime, container.id),
    createDriveResource(accessToken, 'TEST - 公開發布資料庫', spreadsheetMime, container.id),
    createDriveResource(accessToken, 'TEST - 私人藥品圖片', folderMime, container.id),
    createDriveResource(accessToken, 'TEST - 私人備份', folderMime, container.id),
  ]);
  await initializeNewSpreadsheet(master.id, privateSheetSchema, accessToken);
  await initializeNewSpreadsheet(published.id, publicSheetSchema, accessToken);
  await makePublicReader(published.id, accessToken);
  await verifySpreadsheetSchema(master.id, privateSheetSchema, { accessToken });
  await verifyPublicSpreadsheetAfterAclUpdate(published.id, publicSheetSchema, config.apiKey);
  return {
    containerFolderId: container.id,
    privateSpreadsheetId: master.id,
    publicSpreadsheetId: published.id,
    imageFolderId: images.id,
    backupFolderId: backups.id,
  };
}
