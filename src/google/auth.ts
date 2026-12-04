import { fetchGoogle, GoogleApiError } from './http';
import { isAllowedTeacher, type GoogleBootstrapConfig, type GoogleCloudConfig } from './config';
import type { GoogleSession } from './session';

export interface GoogleIdentity { accessToken: string; email: string; expiresAt: number }
export const teacherOAuthScopes = 'openid email https://www.googleapis.com/auth/drive.file';

let script: Promise<void> | undefined;
function loadIdentityScript() {
  script ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts.oauth2) { resolve(); return; }
    const element = document.createElement('script');
    element.src = 'https://accounts.google.com/gsi/client'; element.async = true; element.defer = true;
    element.onload = () => resolve(); element.onerror = () => reject(new Error('無法載入 Google Identity Services。'));
    document.head.append(element);
  });
  return script;
}

export async function signInTeacher(config: GoogleBootstrapConfig): Promise<GoogleIdentity> {
  await loadIdentityScript();
  const token = await new Promise<{ access_token: string; expires_in: number; error?: string }>((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: config.oauthClientId,
      scope: teacherOAuthScopes,
      callback: (response: { access_token: string; expires_in: number; error?: string }) => response.error ? reject(new Error('Google 登入失敗：' + response.error)) : resolve(response),
      error_callback: () => reject(new Error('Google 登入視窗未完成。')),
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });
  const response = await fetchGoogle('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${token.access_token}` } });
  const profile = await response.json() as { email?: string; email_verified?: boolean };
  if (!profile.email || profile.email_verified === false) throw new Error('Google 帳號沒有可驗證的電子郵件。');
  if (!isAllowedTeacher(config, profile.email)) throw new Error('此 Google 帳號不在教師白名單中。管理頁不會載入私人草稿。');
  return { accessToken: token.access_token, email: profile.email.toLowerCase(), expiresAt: Date.now() + Math.max(60, token.expires_in - 60) * 1000 };
}

export const googleSessionFrom = (config: GoogleCloudConfig, identity: GoogleIdentity): GoogleSession => ({ config, ...identity });

export async function diagnoseGoogleAccess(session: GoogleSession) {
  const headers = { authorization: `Bearer ${session.accessToken}` };
  const inspect = async (fileId: string) => {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,capabilities(canEdit),isAppAuthorized,trashed`;
    const response = await fetchGoogle(url, { headers });
    return response.json() as Promise<{ id: string; name: string; mimeType: string; capabilities?: { canEdit?: boolean }; isAppAuthorized?: boolean; trashed?: boolean }>;
  };
  let resources: Awaited<ReturnType<typeof inspect>>[];
  try {
    resources = await Promise.all([
      inspect(session.config.privateSpreadsheetId), inspect(session.config.publicSpreadsheetId),
      inspect(session.config.imageFolderId), inspect(session.config.backupFolderId),
    ]);
  } catch (error) {
    if (error instanceof GoogleApiError && (error.status === 403 || error.status === 404)) {
      throw new Error('Google Drive 拒絕存取已設定的資源。目前使用 drive.file 最小權限，既有檔案必須先由本應用建立或透過 Google Picker 授權；未完成前不會讀寫私人草稿。');
    }
    throw error;
  }
  const [master, published, images, backups] = resources;
  if ([master, published, images, backups].some((resource) => resource.isAppAuthorized === false))
    throw new Error('已設定的 Drive 資源尚未授權給本應用；請先完成 Google Picker 或應用建立資源流程。');
  if (!master.capabilities?.canEdit) throw new Error('登入帳號沒有私人主資料庫的實際 Drive 編輯權限。');
  if (!published.capabilities?.canEdit) throw new Error('登入帳號沒有公開發布資料庫的實際 Drive 編輯權限。');
  if (!images.capabilities?.canEdit || !backups.capabilities?.canEdit) throw new Error('登入帳號沒有圖片或備份資料夾的實際 Drive 編輯權限。');
  return { master, published, images, backups };
}
