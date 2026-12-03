type GoogleTokenResponse = { access_token: string; expires_in: number; error?: string };

interface GooglePickerDocument { id: string; name?: string; mimeType?: string }
interface GooglePickerView {
  setMimeTypes(value: string): GooglePickerView;
  setIncludeFolders(value: boolean): GooglePickerView;
  setSelectFolderEnabled(value: boolean): GooglePickerView;
  setMode(value: string): GooglePickerView;
}
interface GooglePickerBuilder {
  addView(view: GooglePickerView): GooglePickerBuilder;
  setAppId(value: string): GooglePickerBuilder;
  setDeveloperKey(value: string): GooglePickerBuilder;
  setOAuthToken(value: string): GooglePickerBuilder;
  setOrigin(value: string): GooglePickerBuilder;
  setLocale(value: string): GooglePickerBuilder;
  setTitle(value: string): GooglePickerBuilder;
  setCallback(callback: (data: { action?: string; docs?: GooglePickerDocument[] }) => void): GooglePickerBuilder;
  build(): { setVisible(value: boolean): void };
}

interface Window {
  google?: {
    accounts: { oauth2: {
      initTokenClient(options: Record<string, unknown>): { requestAccessToken(options?: Record<string, unknown>): void };
      revoke(token: string, done: () => void): void;
    } };
    picker?: {
      Action: { PICKED: string; CANCEL: string };
      DocsView: new (viewId: string) => GooglePickerView;
      DocsViewMode: { LIST: string };
      PickerBuilder: new () => GooglePickerBuilder;
      ViewId: { DOCS: string };
    };
  };
  gapi?: { load(name: string, options: { callback(): void; onerror(): void; timeout: number; ontimeout(): void }): void };
}
