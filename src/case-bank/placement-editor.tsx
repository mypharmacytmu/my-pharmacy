import { useState } from 'react';
import { download } from '../download';
import type { Assessment, Bank } from './model';
import { readLimitedWorkbook } from './dictionary-admin';
import { inspectPlacements, placementWorkbook } from './placements';

export function PlacementEditor({ assessment, bank, change, perform }: {
  assessment: Assessment; bank: Bank; change: (draft: Assessment) => void;
  perform: (action: () => Promise<void> | void) => Promise<void>;
}) {
  const [file, setFile] = useState<File>();
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [preview, setPreview] = useState<ReturnType<typeof inspectPlacements>>();
  const [stamp, setStamp] = useState('');
  const current = stamp === JSON.stringify(assessment) ? preview : undefined;
  const template = (blank: boolean) => {
    const bytes = placementWorkbook(blank ? undefined : assessment);
    download(new Blob([bytes as Uint8Array<ArrayBuffer>],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), blank ? '藥局格位模板.xlsx' : '目前教師藥局配置.xlsx');
  };
  return <section className="bank-preview">
    <h3>格位 Excel</h3>
    <div className="actions"><button onClick={() => template(true)}>下載空白格位模板</button>
      <button onClick={() => template(false)}>下載目前評量配置</button></div>
    <label>格位 Excel<input type="file" accept=".xlsx" onChange={(event) => { setFile(event.target.files?.[0]); setPreview(undefined); }} /></label>
    <label>格位匯入方式<select value={mode} onChange={(event) => {
      setMode(event.target.value as typeof mode); setPreview(undefined);
    }}><option value="replace">整組取代目前評量配置</option><option value="append">只新增空白格位</option></select></label>
    <button disabled={!file} onClick={() => void perform(async () => {
      if (!file) return;
      setPreview(inspectPlacements(await readLimitedWorkbook(file), assessment, bank, mode));
      setStamp(JSON.stringify(assessment));
    })}>預覽格位配置</button>
    {current && <>
      <p>格位差異 · 新增 {current.added} · 更新 {current.replaced} · 移除 {current.removed}</p>
      <ul>{current.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
      <button disabled={!current.racks} onClick={() => { if (current.racks) change({ ...assessment, racks: current.racks }); setPreview(undefined); }}>
        確認套用格位</button>{' '}<button onClick={() => setPreview(undefined)}>取消格位匯入</button>
    </>}
  </section>;
}
