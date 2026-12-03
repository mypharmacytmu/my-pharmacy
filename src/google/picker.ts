import type { GoogleBootstrapConfig } from './config';

export type PickerResourceKind = 'spreadsheet' | 'folder';
export interface PickedGoogleResource { id: string; name: string; mimeType: string }

const mimeTypes: Record<PickerResourceKind, string> = {
  spreadsheet: 'application/vnd.google-apps.spreadsheet',
  folder: 'application/vnd.google-apps.folder',
};

let pickerScript: Promise<void> | undefined;
function loadPickerScript() {
  pickerScript ??= new Promise<void>((resolve, reject) => {
    const loadModule = () => window.gapi!.load('picker', {
      callback: resolve,
      onerror: () => reject(new Error('Google Picker API 載入失敗。')),
      timeout: 15_000,
      ontimeout: () => reject(new Error('Google Picker API 載入逾時。')),
    });
    if (window.gapi) { loadModule(); return; }
    const element = document.createElement('script');
    element.src = 'https://apis.google.com/js/api.js';
    element.async = true; element.defer = true;
    element.onload = loadModule;
    element.onerror = () => reject(new Error('無法載入 Google Picker API。'));
    document.head.append(element);
  }).catch((error) => { pickerScript = undefined; throw error; });
  return pickerScript;
}

export async function pickGoogleResource(config: GoogleBootstrapConfig, accessToken: string, kind: PickerResourceKind, title: string) {
  if (!config.googleProjectNumber) throw new Error('Google Picker 需要設定 Cloud project number。');
  await loadPickerScript();
  const picker = window.google?.picker;
  if (!picker) throw new Error('Google Picker 尚未完成初始化。');
  return new Promise<PickedGoogleResource>((resolve, reject) => {
    const view = new picker.DocsView(picker.ViewId.DOCS)
      .setMimeTypes(mimeTypes[kind])
      .setMode(picker.DocsViewMode.LIST);
    if (kind === 'folder') view.setIncludeFolders(true).setSelectFolderEnabled(true);
    const dialog = new picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setDeveloperKey(config.apiKey)
      .setAppId(config.googleProjectNumber!)
      .setOrigin(location.origin)
      .setLocale('zh-TW')
      .setTitle(title)
      .setCallback((data) => {
        if (data.action === picker.Action.CANCEL) { reject(new Error('已取消選取 Google Drive 資源。')); return; }
        if (data.action !== picker.Action.PICKED) return;
        const selected = data.docs?.[0];
        if (!selected?.id || selected.mimeType !== mimeTypes[kind]) {
          reject(new Error(kind === 'folder' ? '請選取 Google Drive 資料夾。' : '請選取 Google 試算表。'));
          return;
        }
        resolve({ id: selected.id, name: selected.name ?? selected.id, mimeType: selected.mimeType });
      }).build();
    dialog.setVisible(true);
  });
}
