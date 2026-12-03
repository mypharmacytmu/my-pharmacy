import { useMemo, useState } from 'react';
import { errorText } from '../forms';
import { diagnoseGoogleAccess, googleSessionFrom, type GoogleIdentity } from './auth';
import { hasGoogleResourceIds, withGoogleResourceIds, type GoogleBootstrapConfig, type GoogleCloudConfig, type GoogleResourceIds } from './config';
import { pickGoogleResource, type PickerResourceKind } from './picker';
import { createGoogleTestResources, verifyGoogleResourceSchemas } from './resource-setup';
import type { GoogleSession } from './session';

const resources = [
  ['privateSpreadsheetId', '私人主資料庫', 'spreadsheet'],
  ['publicSpreadsheetId', '公開發布資料庫', 'spreadsheet'],
  ['imageFolderId', '私人藥品圖片資料夾', 'folder'],
  ['backupFolderId', '私人備份資料夾', 'folder'],
] as const satisfies readonly [keyof GoogleResourceIds, string, PickerResourceKind][];

export function GoogleResourceSetupPanel({ config, identity, onReady }: {
  config: GoogleBootstrapConfig;
  identity: GoogleIdentity;
  onReady(session: GoogleSession): void;
}) {
  const [selected, setSelected] = useState<Partial<GoogleResourceIds>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirmedTest, setConfirmedTest] = useState(false);
  const [created, setCreated] = useState<{ config: GoogleCloudConfig; containerFolderId: string }>();
  const exportJson = useMemo(() => created ? JSON.stringify(created.config, null, 2) : '', [created]);

  const finish = async (resolved: GoogleCloudConfig) => {
    const session = googleSessionFrom(resolved, identity);
    await diagnoseGoogleAccess(session);
    await verifyGoogleResourceSchemas(resolved, identity.accessToken);
    return session;
  };

  return <main><section className="panel"><h1>設定 Google 測試資源</h1>
    <p>目前仍使用 <code>drive.file</code>。既有資源必須逐一透過 Google Picker 授權；也可由此測試站建立全新的隔離測試資源。</p>
    <p>白名單只是介面閘門，實際讀寫仍由每一個 Drive／Sheets ACL 決定。</p>
    <h2>選取既有測試資源</h2>
    <p>請選取兩份測試試算表與兩個私人測試資料夾。若設定檔已有 ID，Picker 選取結果必須完全相同。</p>
    <ul>{resources.map(([key, label, kind]) => <li key={key}>
      <button disabled={Boolean(busy)} onClick={() => {
        setBusy(key); setError('');
        void pickGoogleResource(config, identity.accessToken, kind, `選取${label}`).then((item) => {
          const expected = config[key];
          if (expected && expected !== item.id) throw new Error(`${label}與測試站設定檔的 ID 不一致。`);
          setSelected((current) => ({ ...current, [key]: item.id }));
        }).catch((reason) => setError(errorText(reason))).finally(() => setBusy(''));
      }}>{busy === key ? '等待 Google Picker…' : `選取${label}`}</button>{' '}
      {selected[key] ? <span role="status">已選取：{selected[key]}</span> : <span>尚未選取</span>}
    </li>)}</ul>
    <button className="primary" disabled={Boolean(busy) || resources.some(([key]) => !selected[key])} onClick={() => {
      setBusy('verify'); setError('');
      void finish(withGoogleResourceIds(config, selected as GoogleResourceIds)).then(onReady)
        .catch((reason) => setError(errorText(reason))).finally(() => setBusy(''));
    }}>{busy === 'verify' ? '正在核對 ACL 與 schema…' : '驗證並使用所選測試資源'}</button>

    {config.environment === 'test' && !hasGoogleResourceIds(config) && <><hr /><h2>由應用程式建立隔離測試資源</h2>
      <p>此操作會在目前登入帳號建立一個標示 TEST 的容器、兩份試算表及兩個私人資料夾，寫入空白 schema，並只將公開發布試算表設為知道連結即可讀取。圖片與備份資料夾保持私人。</p>
      <label><input type="checkbox" checked={confirmedTest} onChange={(event) => setConfirmedTest(event.currentTarget.checked)} /> 我確認目前使用獨立測試 Google Cloud project 與測試帳號，不是正式資源。</label><br />
      <button disabled={!confirmedTest || Boolean(busy)} onClick={() => {
        setBusy('create'); setError('');
        void createGoogleTestResources(config, identity.accessToken).then(async ({ containerFolderId, ...ids }) => {
          const resolved = withGoogleResourceIds(config, ids);
          await finish(resolved);
          setCreated({ config: resolved, containerFolderId });
        }).catch((reason) => setError(errorText(reason))).finally(() => setBusy(''));
      }}>{busy === 'create' ? '正在建立並讀回驗證…' : '建立全新測試資源'}</button>
    </>}

    {created && <section aria-label="測試資源建立結果"><h2>測試資源建立完成</h2>
      <p role="status">容器資料夾 ID：{created.containerFolderId}</p>
      <p>以下內容不含 secret，但會公開在靜態網站。請將 ID 更新到測試站 Actions Variables 後重新部署；不要套用到正式 Pages。</p>
      <textarea readOnly rows={14} value={exportJson} aria-label="測試站公開設定" />
      <button onClick={() => void navigator.clipboard.writeText(exportJson).catch((reason) => setError(errorText(reason)))}>複製測試站設定</button>{' '}
      <button className="primary" onClick={() => onReady(googleSessionFrom(created.config, identity))}>在目前頁面開始使用</button>
    </section>}
    {error && <p role="alert" className="error">{error}</p>}
  </section></main>;
}
