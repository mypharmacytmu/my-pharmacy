import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formLabel, type RackId } from '../model';
import { Scene } from '../scene';
import type { SimulationCase, StudentAnswer } from '../simulation/model';
import {
  addDraftMedicine, operationAttempts, operationCases, operationQuestion, operationSnapshot,
  operationTransition, questionClock, selectableSlot, type OperationEvent, type OperationRun,
} from './run';
import { formatScore, operationReport, OperationReview, OperationResults } from './report';

const blockedMessages = {
  empty_answer: '請先選取藥品，或使用適用的無法供應選項。',
  item_limit: '超過本題品項上限。請移除品項再提交。',
  invalid_time: '無法取得有效作答時間。請保持頁面開啟再試。',
  not_available: '此品項不在可選的上架庫存。',
  unavailable_not_allowed: '教師評量不提供無法供應選項。',
  insufficient_data: '必要教學資料不足，本題尚未計分。請聯絡教師。',
};
const leaveMessage = '確定要離開營業模式嗎？本次未完成的作答將不會保留。';
const decline = '抱歉，這個我們藥局沒有賣';

export function Operation({ initial, onExit }: { initial: OperationRun; onExit: () => void }) {
  const [run, setRun] = useState(initial);
  const latest = useRef(run);
  const unfinished = run.session.attempts.length < operationCases(run).length;
  const question = operationQuestion(run);
  useEffect(() => {
    if (!unfinished) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [unfinished]);

  function dispatch(event: OperationEvent) {
    const result = operationTransition(latest.current, event);
    latest.current = result.run;
    setRun(result.run);
    if (result.blocked === 'empty_answer' && result.run.mode === 'teacher') return '請先選取藥品。';
    return result.blocked ? blockedMessages[result.blocked] : '';
  }
  function leave() {
    if (!unfinished || window.confirm(leaveMessage)) onExit();
  }

  return <section className="operation">
    <button onClick={leave}>離開營業模式</button>
    {question
      ? <Question key={question.id} run={run} question={question} dispatch={dispatch} />
      : <OperationResults report={operationReport(run)} />}
  </section>;
}

function Question({ run, question, dispatch }: {
  run: OperationRun;
  question: SimulationCase;
  dispatch: (event: OperationEvent) => string;
}) {
  const [rackId, setRackId] = useState<RackId>();
  const [view, setView] = useState<'overview' | 'entrance'>('overview');
  const [reset, setReset] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('');
  const readClock = useRef<() => number>(() => NaN);
  const startHeading = useRef<HTMLHeadingElement>(null);
  const runIndex = run.session.activeIndex;
  const mode = run.mode;
  const attempt = operationAttempts(run)[runIndex];
  const locked = Boolean(attempt);
  const draft = run.session.draft;
  const ids = draft?.kind === 'medicines' ? draft.medicineIds : [];
  const limit = question.kind === 'otc' ? question.maxDistinctMedicines : 1;
  const rack = run.scene.racks.find(({ id }) => id === rackId);
  const snapshot = operationSnapshot(run);
  const taxonomy = mode === 'teacher' ? run.session.publication.edition.taxonomy : run.taxonomy;
  const indication = (id: string) => taxonomy?.indications.find((item) => item.id === id)?.label ?? id;
  const allergy = (id: string) => taxonomy?.drugClasses.find((item) => item.id === id)?.label ?? id;

  useLayoutEffect(() => {
    // The case, draft controls and accessible shelf controls are now mounted.
    readClock.current = questionClock();
    startHeading.current?.focus();
  }, []);

  useEffect(() => {
    if (locked) return;
    const sample = () => {
      const seconds = readClock.current();
      if (Number.isFinite(seconds)) setElapsed(seconds);
    };
    const timer = window.setInterval(sample, 200);
    document.addEventListener('visibilitychange', sample);
    window.addEventListener('focus', sample);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sample);
      window.removeEventListener('focus', sample);
    };
  }, [locked]);

  function change(answer: StudentAnswer | null) {
    setMessage(dispatch({ type: 'draft', caseId: question.id, answer }));
  }
  function pickSlot(index: number) {
    if (locked || !rack) return;
    const id = selectableSlot(snapshot, rack.id, index);
    if (id) change(addDraftMedicine(draft, id, question));
  }
  function camera(next: 'overview' | 'entrance') {
    setView(next);
    setReset((previous) => previous + 1);
  }

  return <>
    <p className="eyebrow">{mode === 'personal' ? '個人藥局營業體驗' : '教師指定藥局評量'}</p>
    <h1 ref={startHeading} tabIndex={-1}>{question.title}</h1>
    <p>第 {runIndex + 1}／{operationCases(run).length} 題 · {question.kind === 'otc' ? 'OTC' : 'RX'}</p>
    {mode === 'personal' && <p>
      預定 {run.session.plan.planned.otc + run.session.plan.planned.prescription} 題，
      實際 {run.session.plan.actual.otc + run.session.plan.actual.prescription} 題
      {run.session.plan.diagnostics.length > 0 && '。部分案例因資料不足略過，這不代表庫存不足。'}
    </p>}
    <div className="operation-grid">
      <div>
        <div className="actions operation-tools">
          {rack && <button onClick={() => setRackId(undefined)}>返回藥局總覽</button>}
          {run.scene.layout === 'c05' && !rack && <button onClick={() => camera('entrance')}>入口視角</button>}
          <button onClick={() => camera('overview')}>恢復預設視角</button>
        </div>
        <Scene game={run.scene} rack={rack} reset={reset} view={view} onRack={setRackId} onSlot={locked ? undefined : pickSlot} />
        {!rack && <nav className="position-list" aria-label="選擇藥架">
          {run.scene.racks.map(({ id, name }) =>
            <button key={id} onClick={() => setRackId(id)}>{id}{name && ` · ${name}`}</button>)}
        </nav>}
        {rack && <div className="actions" aria-label="可選格位">
          {Object.entries(rack.items).map(([slot, id]) => {
            const item = run.scene.catalog.find((medicine) => medicine.id === id);
            if (!item) return null;
            return <button key={slot} disabled={locked || !selectableSlot(snapshot, rack.id, Number(slot))}
              onClick={() => pickSlot(Number(slot))}>選取 {item.genericName}（第 {Number(slot) + 1} 格）</button>;
          })}
        </div>}
      </div>
      <aside className="panel">
        <h2>案例與作答</h2>
        <p className="operation-prompt">{question.prompt}</p>
        {question.kind === 'otc' && <>
          <p>需求：{question.requiredIndicationIds.map(indication).join('、')}</p>
          <p>過敏分類：{question.allergyDrugClassIds.map(allergy).join('、') || '未指定'}</p>
          <p>懷孕狀態：{{ yes: '是', no: '否', unknown: '未知' }[question.pregnancy]}</p>
        </>}
        <p>品項上限 {limit} · 目標 {question.targetSeconds} 秒</p>
        <p>經過 <output aria-label="作答秒數">{formatScore(attempt?.scoring.elapsedSeconds ?? elapsed)}</output> 秒</p>
        {!attempt && <>
          <h3>答案草稿</h3>
          {draft?.kind === 'unavailable' ? <p>{decline}</p> : ids.length === 0 ? <p>尚未選藥。</p> :
            <ul aria-label="已選品項">{ids.map((id) => {
              const item = run.scene.catalog.find((medicine) => medicine.id === id);
              return <li key={id}>{item ? `${item.genericName} · ${item.strength} · ${formLabel(item.dosageFormId)}` : id}
                <button onClick={() => change({ kind: 'medicines', medicineIds: ids.filter((itemId) => itemId !== id) })}
                  aria-label={`移除 ${item?.genericName ?? id}`}>移除</button>
              </li>;
            })}</ul>}
          {ids.length > limit && <p role="status">目前超過品項上限。</p>}
          <div className="actions">
            {mode === 'personal' && <button onClick={() =>
              change(draft?.kind === 'unavailable' ? null : { kind: 'unavailable' })}>
              {draft?.kind === 'unavailable' ? '取消無法供應' : decline}
            </button>}
            <button className="primary" onClick={() => setMessage(dispatch({
              type: 'submit', caseId: question.id, elapsedSeconds: readClock.current(),
            }))}>提交答案</button>
          </div>
        </>}
        {message && <p role="alert">{message}</p>}
        {attempt && <>
          <p role="status">已提交，答案已鎖定。</p>
          {attempt.notice && <p role="status">{attempt.notice}</p>}
          <OperationReview item={operationReport(run).items[runIndex]} />
          <button className="primary" onClick={() => dispatch({ type: 'next', caseId: question.id })}>
            {runIndex + 1 === operationCases(run).length ? '查看整場結果' : '下一題'}
          </button>
        </>}
      </aside>
    </div>
  </>;
}
