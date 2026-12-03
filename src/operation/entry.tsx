import { useEffect, useRef, useState } from 'react';
import type { Game } from '../model';
import { activateC05 } from '../c05';
import { loadTeacherVersion, type TeacherLoadResult } from '../simulation/teacher-loader';
import { createPersonalSession } from '../simulation/personal-session';
import { createTeacherSession } from '../simulation/teacher-session';
import { browserTeacherReader, loadPersonalPractice, OperationReadError } from './data';
import { snapshotScene, type OperationRun } from './run';

export function PersonalStart({ game, onStart, onBack }: {
  game: Game; onStart: (run: OperationRun) => void; onBack: () => void;
}) {
  const [message, setMessage] = useState('載入個人練習案例…');
  useEffect(() => {
    const request = new AbortController();
    loadPersonalPractice(game, request.signal).then(({ plan, taxonomy }) => {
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
      onStart({ mode: 'personal', session: createPersonalSession(plan), taxonomy, scene: activateC05(snapshotScene(plan.snapshot, game)) });
    }).catch((error: unknown) => {
      if (request.signal.aborted) return;
      console.debug('Personal practice load failed', error);
      setMessage(error instanceof OperationReadError && error.status === 404
        ? '目前沒有發布個人練習案例。'
        : '無法載入個人練習。請教師確認案例版本與藥品映射。');
    });
    return () => request.abort();
  }, [game, onStart]);
  return <section className="panel">
    <h1>個人藥局營業體驗</h1>
    <p role="status">{message}</p>
    <button onClick={onBack}>返回自由規劃</button>
  </section>;
}

const teacherErrors = {
  invalid_code: '請輸入六位英數混合的教師代碼。',
  not_found: '找不到這組教師代碼。',
  disabled: '這組教師代碼已停用。',
  load_failed: '無法讀取教師評量資料，請稍後重試。',
  validation_failed: '教師評量資料未通過驗證，請聯絡教師。',
};

function selectedTeacherCaseIds(publication: Extract<TeacherLoadResult, { status: 'loaded' }>['publication']) {
  if (publication.schedule.kind === 'fixed') return [...publication.schedule.caseIds];
  const byId = new Map(publication.edition.cases.map((item) => [item.id, item]));
  const shuffle = (items: string[]) => {
    for (let i = items.length - 1; i > 0; i--) {
      const random = new Uint32Array(1); crypto.getRandomValues(random);
      const index = random[0] % (i + 1); [items[i], items[index]] = [items[index], items[i]];
    }
    return items;
  };
  const otc = shuffle(publication.schedule.caseIds.filter((id) => byId.get(id)?.kind === 'otc')).slice(0, publication.schedule.counts.otc);
  const prescription = shuffle(publication.schedule.caseIds.filter((id) => byId.get(id)?.kind === 'prescription')).slice(0, publication.schedule.counts.prescription);
  return shuffle([...otc, ...prescription]);
}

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
        setLoaded(result);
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
        session: createTeacherSession(publication, name, selectedTeacherCaseIds(publication)),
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
