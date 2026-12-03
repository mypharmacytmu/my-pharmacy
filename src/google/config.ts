export interface GoogleBootstrapConfig {
  schemaVersion: 1 | 2;
  environment: 'test' | 'production';
  googleProjectNumber?: string;
  oauthClientId: string;
  apiKey: string;
  privateSpreadsheetId?: string;
  publicSpreadsheetId?: string;
  imageFolderId?: string;
  backupFolderId?: string;
  teacherAllowlist: string[];
}

export interface GoogleCloudConfig extends GoogleBootstrapConfig {
  privateSpreadsheetId: string;
  publicSpreadsheetId: string;
  imageFolderId: string;
  backupFolderId: string;
}

export interface GoogleResourceIds {
  privateSpreadsheetId: string;
  publicSpreadsheetId: string;
  imageFolderId: string;
  backupFolderId: string;
}

const forbidden = /client[_-]?secret|private[_-]?key|service[_-]?account/i;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{10,}$/.test(value);

export function validateGoogleBootstrapConfig(value: unknown): GoogleBootstrapConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Google 設定檔格式錯誤。');
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => forbidden.test(key))) throw new Error('公開前端設定不得包含 client secret、私鑰或 service account。');
  const schemaVersion = raw.schemaVersion;
  const environment = schemaVersion === 1 ? 'production' : raw.environment;
  const resources = [raw.privateSpreadsheetId, raw.publicSpreadsheetId, raw.imageFolderId, raw.backupFolderId];
  const providedResources = resources.filter((value) => value !== undefined && value !== '').length;
  if ((schemaVersion !== 1 && schemaVersion !== 2) || (environment !== 'test' && environment !== 'production') ||
      typeof raw.oauthClientId !== 'string' || !raw.oauthClientId.endsWith('.apps.googleusercontent.com') || !id(raw.apiKey) ||
      (schemaVersion === 2 && (typeof raw.googleProjectNumber !== 'string' || !/^\d{6,20}$/.test(raw.googleProjectNumber))) ||
      (schemaVersion === 1 && providedResources !== 4) || (providedResources !== 0 && providedResources !== 4) ||
      (providedResources === 4 && (!resources.every(id) || new Set(resources).size !== resources.length)) ||
      !Array.isArray(raw.teacherAllowlist) || !raw.teacherAllowlist.length ||
      !raw.teacherAllowlist.every((email) => typeof email === 'string' && /^[^@\s]+@[^@\s]+$/.test(email))) {
    throw new Error('Google 設定未完成：請檢查環境、Cloud project number、OAuth Client ID、API key、資源 ID 與教師白名單。');
  }
  return {
    schemaVersion,
    environment,
    ...(schemaVersion === 2 && { googleProjectNumber: String(raw.googleProjectNumber) }),
    oauthClientId: String(raw.oauthClientId),
    apiKey: String(raw.apiKey),
    ...(providedResources === 4 && {
      privateSpreadsheetId: String(raw.privateSpreadsheetId),
      publicSpreadsheetId: String(raw.publicSpreadsheetId),
      imageFolderId: String(raw.imageFolderId),
      backupFolderId: String(raw.backupFolderId),
    }),
    teacherAllowlist: [...new Set((raw.teacherAllowlist as string[]).map((email) => email.trim().toLowerCase()))],
  };
}

export const hasGoogleResourceIds = (config: GoogleBootstrapConfig): config is GoogleCloudConfig =>
  id(config.privateSpreadsheetId) && id(config.publicSpreadsheetId) && config.privateSpreadsheetId !== config.publicSpreadsheetId &&
  id(config.imageFolderId) && id(config.backupFolderId);

export function withGoogleResourceIds(config: GoogleBootstrapConfig, resources: GoogleResourceIds): GoogleCloudConfig {
  return validateGoogleCloudConfig({ ...config, ...resources });
}

export function validateGoogleCloudConfig(value: unknown): GoogleCloudConfig {
  const config = validateGoogleBootstrapConfig(value);
  if (!hasGoogleResourceIds(config)) throw new Error('Google 設定未完成：尚未指定兩份試算表與兩個 Drive 資料夾。');
  return config;
}

let cached: Promise<GoogleBootstrapConfig | undefined> | undefined;
export function loadGoogleCloudConfig(signal?: AbortSignal) {
  cached ??= fetch(import.meta.env.BASE_URL + 'my-pharmacy-config.json', { signal, cache: 'no-store' }).then(async (response) => {
    if (response.status === 404 || (response.ok && response.headers.get('content-type')?.includes('text/html'))) return undefined;
    if (!response.ok) throw new Error(`Google 設定檔讀取失敗（${response.status}）。`);
    return validateGoogleBootstrapConfig(await response.json());
  }).catch((error) => { cached = undefined; throw error; });
  return cached;
}

export const isAllowedTeacher = (config: GoogleBootstrapConfig, email: string) =>
  config.teacherAllowlist.includes(email.trim().toLowerCase());
