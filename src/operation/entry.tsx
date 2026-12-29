import { useEffect, useRef, useState } from 'react';
import type { Game } from '../model';
import { activateC05 } from '../c05';
import { loadTeacherVersion, type TeacherLoadResult } from '../simulation/teacher-loader';
import { createPersonalSession } from '../simulation/personal-session';
import { createTeacherSession } from '../simulation/teacher-session';
import { assessmentEntryAllowed, selectTeacherSessionCaseIds } from '../simulation/teacher-publication';
import {
  browserTeacherReader, loadPersonalPractice, OperationReadError, planPublishedAssessment,
} from './data';
import { snapshotScene, type OperationRun } from './run';

export function PersonalStart({ game, onStart, onBack, initialCode = '' }: {
  game: Game; onStart: (run: OperationRun) => void; onBack: () => void; initialCode?: string;
}) {
  const [view, setView] = useState<'choice' | 'random' | 'assessment'>(initialCode ? 'assessment' : 'choice');
  const [loaded, setLoaded] = useState<Extract<TeacherLoadResult, { status: 'loaded' }>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const reset = (next: typeof view) => {
    pending.current?.abort(); pending.current = null;
    setBusy(false); setMessage(''); setLoaded(undefined); setView(next);
  };
  const explainPlanFailure = (plan: ReturnType<typeof planPublishedAssessment>) => plan.diagnostics.length
    ? `無法開始：部分藥品缺少可供評分的教學映射（${plan.diagnostics.map(({ caseId }) => caseId).join('、')}）。`
    : '無法開始：這份考卷沒有可載入的案例。';
  return <section className="panel operation-entry">
    <h1>我的藥局營業練習</h1>
    {view === 'choice' && <>
      <p>選擇隨機題庫，或輸入教師提供的已發布考卷代碼；兩種方式都使用你目前的藥架與庫存。</p>
      <div className="menu">
        <button className="primary" onClick={async () => {
          if (pending.current) return;
          setView('random'); setBusy(true); setMessage('正在載入隨機個人練習…');
          const request = new AbortController(); pending.current = request;
          try {
            const { plan, taxonomy } = await loadPersonalPractice(game, request.signal);
            if (request.signal.aborted) return;
            if (plan.status === 'cannot_start') {
              setMessage(plan.diagnostics.length
                ? `無法開始：請教師檢查以下案例的教學或安全映射。 ${
                  plan.diagnostics.map((item) => `${item.caseId}（${
                    item.medicineIds.map((id) => game.catalog.find((medicine) => medicine.id === id)?.genericName ?? id).join('、')
                  }）`).join('、')
                }`
                : '無法開始：目前沒有符合設定、已開放的個人練習案例。');
              return;
            }
            onStart({ mode: 'personal', experience: 'random-practice', session: createPersonalSession(plan), taxonomy,
              scene: activateC05(snapshotScene(plan.snapshot, game)) });
          } catch (error) {
            if (request.signal.aborted) return;
            console.debug('Personal practice load failed', error);
            setMessage(error instanceof OperationReadError && error.status === 404
              ? '目前沒有發布個人練習案例。'
              : '無法載入個人練習。請教師確認案例版本與藥品映射。');
          } finally {
            if (pending.current === request) { pending.current = null; setBusy(false); }
          }
        }}>隨機個人練習<span>使用目前個人練習題庫的既有抽題規則</span></button>
        <button onClick={() => reset('assessment')}>輸入考卷代碼<span>使用已發布考卷的病人與排題設定</span></button>
      </div>
    </>}
    {view === 'random' && <>
      <p role={message.startsWith('無法') ? 'alert' : 'status'}>{message}</p>
      <button disabled={busy} onClick={() => reset('choice')}>返回選擇方式</button>
    </>}
    {view === 'assessment' && !loaded && <form onSubmit={async (event) => {
      event.preventDefault();
      if (pending.current) return;
      const code = String(new FormData(event.currentTarget).get('code'));
      const request = new AbortController(); pending.current = request;
      setBusy(true); setMessage('');
      const result = await loadTeacherVersion(code, browserTeacherReader(request.signal));
      if (request.signal.aborted) return;
      pending.current = null; setBusy(false);
      if (result.status === 'loaded') {
        if (!assessmentEntryAllowed(result.publication, 'personal-assessment')) setMessage('此代碼僅適用教師指定藥局，請從首頁進入。');
        else setLoaded(result);
      }
      else {
        console.debug('Personal assessment load failed', result);
        setMessage(result.status === 'load_failed' && result.stage === 'v2_index' &&
          result.cause instanceof OperationReadError && result.cause.status === 404
          ? '目前沒有發布考卷資料。' : teacherErrors[result.status]);
      }
    }}>
      <p>只會載入已發布且啟用的考卷。考卷不會覆蓋你的藥架，也不會自動補進缺少的藥品。</p>
      <label>考卷代碼<input required name="code" autoComplete="off" spellCheck={false} defaultValue={initialCode} /></label>
      <button className="primary" disabled={busy}>{busy ? '載入中…' : '載入考卷'}</button>
      <button type="button" disabled={busy} onClick={() => reset('choice')}>返回選擇方式</button>
    </form>}
    {view === 'assessment' && loaded && <form onSubmit={(event) => {
      event.preventDefault();
      const studentName = String(new FormData(event.currentTarget).get('student')).trim();
      if (!studentName) { setMessage('請輸入你的名字。'); return; }
      try {
        const plan = planPublishedAssessment(game, loaded.publication, selectTeacherSessionCaseIds(loaded.publication));
        if (plan.status === 'cannot_start') { setMessage(explainPlanFailure(plan)); return; }
        onStart({ mode: 'personal', experience: 'assessment', studentName,
          session: createPersonalSession(plan), taxonomy: structuredClone(loaded.publication.edition.taxonomy),
          scene: activateC05(snapshotScene(plan.snapshot, game)) });
      } catch (error) {
        console.debug('Personal assessment planning failed', error);
        setMessage('考卷已載入，但無法建立本次練習。請確認藥品資料後重試。');
      }
    }}>
      <p role="status">載入成功，請輸入你的名字</p>
      <label>你的名字<input required name="student" autoComplete="off" /></label>
      <div className="actions">
        <button className="primary">使用我的藥局開始</button>
        <button type="button" onClick={() => { setLoaded(undefined); setMessage(''); }}>輸入其他代碼</button>
      </div>
    </form>}
    {message && view === 'assessment' && <p role="alert">{message}</p>}
    <button onClick={onBack}>返回我的藥局</button>
  </section>;
}

const teacherErrors = {
  invalid_code: '請輸入六位英數混合的教師代碼。',
  not_found: '找不到這組教師代碼。',
  disabled: '這組教師代碼已停用。',
  load_failed: '無法讀取教師評量資料，請稍後重試。',
  validation_failed: '教師評量資料未通過驗證，請聯絡教師。',
};

export function TeacherStart({ onStart, initialCode = '' }: { onStart: (run: OperationRun) => void; initialCode?: string }) {
  const [loaded, setLoaded] = useState<Extract<TeacherLoadResult, { status: 'loaded' }>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const publication = loaded?.publication;
  return <section className="panel operation-entry">
    <h1>教師指定藥局</h1>
    {!publication ? <form key="teacher-code" onSubmit={async (event) => {
      event.preventDefault();
      if (pending.current) return;
      const code = String(new FormData(event.currentTarget).get('code'));
      const request = new AbortController();
      pending.current = request;
      setBusy(true);
      setMessage('');
      const result = await loadTeacherVersion(code, browserTeacherReader(request.signal));
      if (request.signal.aborted) return;
      pending.current = null;
      setBusy(false);
      if (result.status === 'loaded') {
        if (!assessmentEntryAllowed(result.publication, 'teacher-assessment')) setMessage('此代碼僅適用個人藥局考卷，請進入我的藥局後開始營業。');
        else setLoaded(result);
      } else {
        console.debug('Teacher operation load failed', result);
        setMessage(result.status === 'load_failed' && result.stage === 'v2_index' &&
          result.cause instanceof OperationReadError && result.cause.status === 404
          ? '目前沒有發布教師評量。'
          : teacherErrors[result.status]);
      }
    }}>
      <label>教師代碼<input required name="code" autoComplete="off" defaultValue={initialCode} /></label>
      <button className="primary" disabled={busy}>{busy ? '載入中…' : '載入教師藥局'}</button>
    </form> : <form key="student-name" onSubmit={(event) => {
      event.preventDefault();
      const name = String(new FormData(event.currentTarget).get('student')).trim();
      if (!name) { setMessage('請輸入學生姓名。'); return; }
      onStart({
        mode: 'teacher',
        session: createTeacherSession(publication, name, selectTeacherSessionCaseIds(publication)),
        scene: snapshotScene(publication.edition.pharmacy),
      });
    }}>
      <p role="status">載入成功，準備開始！</p>
      <label>學生姓名<input required name="student" autoComplete="off" /></label>
      <button className="primary">開始評量</button>
      <button type="button" onClick={() => { setLoaded(undefined); setMessage(''); }}>再來一次</button>
    </form>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
