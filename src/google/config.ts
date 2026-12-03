export interface GoogleCloudConfig {
  schemaVersion: 1;
  oauthClientId: string;
  apiKey: string;
  privateSpreadsheetId: string;
  publicSpreadsheetId: string;
  imageFolderId: string;
  backupFolderId: string;
  teacherAllowlist: string[];
}

const forbidden = /client[_-]?secret|private[_-]?key|service[_-]?account/i;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{10,}$/.test(value);

export function validateGoogleCloudConfig(value: unknown): GoogleCloudConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Google 設定檔格式錯誤。');
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => forbidden.test(key))) throw new Error('公開前端設定不得包含 client secret、私鑰或 service account。');
  if (raw.schemaVersion !== 1 || typeof raw.oauthClientId !== 'string' || !raw.oauthClientId.endsWith('.apps.googleusercontent.com') ||
      !id(raw.apiKey) || !id(raw.privateSpreadsheetId) || !id(raw.publicSpreadsheetId) ||
      raw.privateSpreadsheetId === raw.publicSpreadsheetId || !id(raw.imageFolderId) || !id(raw.backupFolderId) ||
      !Array.isArray(raw.teacherAllowlist) || !raw.teacherAllowlist.length ||
      !raw.teacherAllowlist.every((email) => typeof email === 'string' && /^[^@\s]+@[^@\s]+$/.test(email))) {
    throw new Error('Google 設定未完成：請檢查 OAuth Client ID、API key、兩份試算表、Drive 資料夾與教師白名單。');
  }
  return {
    schemaVersion: 1,
    oauthClientId: String(raw.oauthClientId),
    apiKey: String(raw.apiKey),
    privateSpreadsheetId: String(raw.privateSpreadsheetId),
    publicSpreadsheetId: String(raw.publicSpreadsheetId),
    imageFolderId: String(raw.imageFolderId),
    backupFolderId: String(raw.backupFolderId),
    teacherAllowlist: [...new Set((raw.teacherAllowlist as string[]).map((email) => email.trim().toLowerCase()))],
  };
}

let cached: Promise<GoogleCloudConfig | undefined> | undefined;
export function loadGoogleCloudConfig(signal?: AbortSignal) {
  cached ??= fetch(import.meta.env.BASE_URL + 'my-pharmacy-config.json', { signal, cache: 'no-store' }).then(async (response) => {
    if (response.status === 404 || (response.ok && response.headers.get('content-type')?.includes('text/html'))) return undefined;
    if (!response.ok) throw new Error(`Google 設定檔讀取失敗（${response.status}）。`);
    return validateGoogleCloudConfig(await response.json());
  }).catch((error) => { cached = undefined; throw error; });
  return cached;
}

export const isAllowedTeacher = (config: GoogleCloudConfig, email: string) =>
  config.teacherAllowlist.includes(email.trim().toLowerCase());
