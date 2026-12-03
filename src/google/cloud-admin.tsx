import { useEffect, useState, type ReactNode } from 'react';
import { errorText } from '../forms';
import { diagnoseGoogleAccess, googleSessionFrom, signInTeacher, type GoogleIdentity } from './auth';
import { hasGoogleResourceIds, loadGoogleCloudConfig, type GoogleBootstrapConfig } from './config';
import { inspectLegacyMigration, mergeLegacyMigration, readLegacyIndexedDb, type LegacyTeachingDraft } from './migration';
import { readCloudBank, saveCloudBank } from './private-bank';
import { googleSession, setGoogleSession } from './session';
import { blankBank, type Bank } from '../case-bank/model';
import { readCloudTeachingDraft, saveCloudTeachingDraft } from './private-teaching';
import { createDriveBackup } from './backup';
import { GoogleResourceSetupPanel } from './resource-setup-panel';

export function CloudAdminGate({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<GoogleBootstrapConfig | null>();
  const [session, setSession] = useState(googleSession());
  const [identity, setIdentity] = useState<GoogleIdentity>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void loadGoogleCloudConfig().then((value) => setConfig(value ?? null)).catch((reason) => { setError(errorText(reason)); setConfig(null); }); }, []);
  if (config === undefined) return <main><p role="status">正在檢查 Google 雲端設定…</p></main>;
  if (config === null) return (import.meta.env.DEV || import.meta.env.VITE_E2E_LEGACY_ADMIN === 'true') ? <>
    <div className="cloud-warning">本機原型模式：尚未設定 Google，以下 IndexedDB 內容只供遷移預覽，不是團隊權威草稿。</div>
    {children}
  </> : <main><section className="panel"><h1>Google 雲端設定尚未完成</h1>
    <p>管理頁已安全停止；不會退回公開寫入或把瀏覽器 IndexedDB 當作權威資料。</p>
    <p role="alert" className="error">{error || '請由專案管理者建立 public/my-pharmacy-config.json 並完成 OAuth、Sheets 與 Drive 分享權限。'}</p>
  </section></main>;
  if (identity && !session) return <>{error && <p role="alert" className="error">{error}</p>}
    <GoogleResourceSetupPanel config={config} identity={identity} onReady={(next) => { setGoogleSession(next); setSession(next); setError(''); }} /></>;
  if (!session) return <main><section className="panel"><h1>教材管理登入</h1>
    <p>白名單只控制管理頁流程；真正的讀寫權限仍由 Google Drive 分享設定決定。</p>
    <button className="primary" disabled={busy} onClick={() => {
      setBusy(true); setError('');
      void signInTeacher(config).then(async (nextIdentity) => {
        if (!hasGoogleResourceIds(config)) { setIdentity(nextIdentity); return; }
        const next = googleSessionFrom(config, nextIdentity);
        try { await diagnoseGoogleAccess(next); setGoogleSession(next); setSession(next); }
        catch (reason) { setIdentity(nextIdentity); setError(errorText(reason)); }
      }).catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
    }}>{busy ? '正在驗證帳號與 Drive 權限…' : '使用 Google 教師帳號登入'}</button>
    {error && <p role="alert" className="error">{error}</p>}
  </section></main>;
  return <>{children}<CloudMigrationPanel email={session.email} /></>;
}

function CloudMigrationPanel({ email }: { email: string }) {
  const [preview, setPreview] = useState<ReturnType<typeof inspectLegacyMigration>>();
  const [migration, setMigration] = useState<{ current: { bank: Bank; teaching: LegacyTeachingDraft }; incoming: { bank?: Bank; teaching?: LegacyTeachingDraft } }>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  return <aside className="cloud-tools panel" aria-label="Google 雲端狀態">
    <h2>Google 雲端狀態</h2><p>已登入：{email}。草稿寫入私人主資料庫，學生只讀公開發布資料庫。</p>
    <button onClick={() => { setError(''); setNotice(''); void Promise.all([
      readCloudBank(), readCloudTeachingDraft(), readLegacyIndexedDb('my-pharmacy-case-bank-v1', 'drafts', 'bank'),
      readLegacyIndexedDb('my-pharmacy-admin-v1', 'drafts', 'current'),
    ]).then(([bank, teaching, legacyBank, legacyTeaching]) => {
      const data = { current: { bank, teaching }, incoming: { bank: (legacyBank as Bank | undefined) ?? blankBank, teaching: legacyTeaching as LegacyTeachingDraft | undefined } };
      setMigration(data); setPreview(inspectLegacyMigration(data.current, data.incoming));
    }).catch((reason) => setError(errorText(reason))); }}>預覽此瀏覽器的舊 IndexedDB 搬移</button>{' '}
    <button onClick={() => { setError(''); setNotice(''); void readCloudBank().then((bank) => createDriveBackup(bank, 'manual'))
      .then((backup) => setNotice(`團隊 Drive 備份完成：${backup.createdAt} · ${backup.sha256.slice(0, 12)}…`))
      .catch((reason) => setError(errorText(reason))); }}>建立團隊 Drive JSON 備份</button>
    {preview && <div role="status"><p>案例新增 {preview.cases.added}、重複 {preview.cases.duplicates}；藥品新增 {preview.medicines.added}；評量新增 {preview.assessments.added}；衝突 {preview.conflicts.length}。</p>
      <p>{preview.canCommit ? '預覽通過。原型不會自動清除舊 IndexedDB；須另行確認後才可提交。' : '有衝突，已阻止自動覆寫。'}</p></div>}
    {preview?.canCommit && migration && <button className="primary" onClick={() => {
      if (!confirm('確認將預覽中的新資料寫入團隊私人 Google 資源？舊 IndexedDB 仍會保留。')) return;
      setError(''); const merged = mergeLegacyMigration(migration.current, migration.incoming);
      void Promise.all([saveCloudBank(merged.bank, migration.current.bank.updatedAt), saveCloudTeachingDraft(merged.teaching)])
        .then(() => { setNotice('舊草稿已寫入雲端並讀回時可見；舊 IndexedDB 未刪除。'); setPreview(undefined); setMigration(undefined); })
        .catch((reason) => setError(errorText(reason)));
    }}>確認搬移到私人 Google 資源</button>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </aside>;
}
