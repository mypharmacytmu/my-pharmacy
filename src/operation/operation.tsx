import { availableInventory } from '../simulation/engine';
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fallbackDialogue, type DialoguePresentation, type PatientDialogue } from './dialogue';
import { loadPatientDialogue } from './data';
import { arrivalSeconds } from './patient';
import { formLabel, type Medicine, type RackId } from '../model';
import { Scene } from '../scene';
import type { SimulationCase, StudentAnswer } from '../simulation/model';
import {
  addDraftMedicine, operationAttempts, operationCases, operationQuestion, operationSnapshot,
  operationTransition, questionClock, selectableSlot, type OperationEvent, type OperationRun,
} from './run';
import { formatScore, operationReport, OperationResults } from './report';
import { medicineDisplayName } from './medicine-display';
import { loadTeacherPhotoCandidates, matchTeacherPhotos, type PhotoCandidate } from './teacher-photos';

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

export function Operation({ initial, onExit, onRestart }: {
  initial: OperationRun; onExit: () => void; onRestart?: () => void;
}) {
  const [run, setRun] = useState(initial);
  const latest = useRef(run);
  const [presentation, setPresentation] = useState<DialoguePresentation>();
  const [photoCandidates, setPhotoCandidates] = useState<PhotoCandidate[]>([]);
  useEffect(() => {
    if (run.mode !== 'teacher') return;
    const request = new AbortController();
    void loadTeacherPhotoCandidates(request.signal).then(candidates => {
      if (!request.signal.aborted) setPhotoCandidates(candidates);
    }).catch(() => { /* keep the assessment usable if the optional teaching photos cannot be read */ });
    return () => request.abort();
  }, [run.mode]);
  const displayScene = useMemo(() => {
    if (run.mode !== 'teacher') return run.scene;
    const branded = run.scene.catalog.map(medicine =>
      presentation && Object.hasOwn(presentation.teacherBrands, medicine.id)
        ? { ...medicine, brand: presentation.teacherBrands[medicine.id] }
        : medicine);
    return { ...run.scene, catalog: matchTeacherPhotos(branded, photoCandidates).map(medicine =>
      medicine.image ? { ...medicine, crop: { mode: 'contain' as const, x: 0.5, y: 0.5, zoom: 1 } } : medicine) };
  }, [run.mode, run.scene, presentation, photoCandidates]);
  const dialogues = presentation?.cases;
  const version = run.mode === 'personal' ? run.session.plan.sourceVersion : run.session.version.version;
  useEffect(() => {
    const request = new AbortController();
    const source = run.mode === 'personal' && run.experience === 'assessment' ? 'personal-assessment' : run.mode;
    void loadPatientDialogue(source, version, request.signal).then((loaded) => {
      if (!request.signal.aborted) setPresentation(loaded);
    });
    return () => request.abort();
  }, [run.mode, run.mode === 'personal' ? run.experience : undefined, version]);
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
    {question && onRestart && <button onClick={() => {
      if (!unfinished || window.confirm('確定要重新開始嗎？目前作答進度將不會保留。')) onRestart();
    }}>再來一次</button>}
    {question
      ? <Question key={question.id} run={{ ...run, scene: displayScene }} question={question} dialogue={dialogues && Object.hasOwn(dialogues, question.id) ? dialogues[question.id] : fallbackDialogue} dispatch={dispatch} />
      : <OperationResults report={operationReport(run, presentation?.teacherBrands)} onRestart={onRestart} />}
  </section>;
}

function Question({ run, question, dialogue, dispatch }: {
  run: OperationRun;
  question: SimulationCase;
  dialogue: PatientDialogue;
  dispatch: (event: OperationEvent) => string;
}) {
  const [rackId, setRackId] = useState<RackId>();
  const [view, setView] = useState<'overview' | 'entrance'>('overview');
  const [reset, setReset] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [phase, setPhase] = useState<'entering' | 'waiting_for_dialog' | 'dialog_open' | 'answering'>('entering');
  const advancing = useRef(false);
  const [reopen, setReopen] = useState(false);
  const [reducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const patientDialog = useRef<HTMLDialogElement>(null);
  const talkFallback = useRef<HTMLButtonElement>(null);
  const talkOrigin = useRef<HTMLElement>(null);
  const [message, setMessage] = useState('');
  const [highlightedSlot, setHighlightedSlot] = useState<number>();
  const [pendingSlot, setPendingSlot] = useState<number>();
  const sceneFocus = useRef<HTMLDivElement>(null);
  const readClock = useRef<(() => number) | null>(null);
  const startHeading = useRef<HTMLHeadingElement>(null);
  const runIndex = run.session.activeIndex;
  const mode = run.mode;
  const attempt = operationAttempts(run)[runIndex];
  const locked = Boolean(attempt);
  const displayElapsed = attempt?.scoring.elapsedSeconds ?? elapsed;
  const answering = phase === 'answering';
  const canChoose = answering && !locked;
  const dialogueOpen = phase === 'dialog_open' || reopen;
  const arrived = () => setPhase((value) => value === 'entering' ? 'waiting_for_dialog' : value);
  useEffect(() => {
    if (phase !== 'entering') return;
    // The timer is also the non-WebGL/legacy fallback, independent from the scoring clock.
    const timer = window.setTimeout(arrived, reducedMotion || run.scene.layout !== 'c05' ? 0 : (arrivalSeconds + 0.65) * 1000);
    return () => window.clearTimeout(timer);
  }, [phase, reducedMotion, run.scene.layout]);
  useLayoutEffect(() => {
    if (!dialogueOpen) return;
    const dialog = patientDialog.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [dialogueOpen]);
  function talk() {
    if (phase !== 'waiting_for_dialog' && !canChoose) return;
    talkOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (answering) setReopen(true);
    else setPhase('dialog_open');
  }
  function closePatient(start = false) {
    patientDialog.current?.close();
    if (answering) setReopen(false);
    else if (start) {
      readClock.current ??= questionClock();
      setPhase('answering');
    } else setPhase('waiting_for_dialog');
    if (talkOrigin.current?.isConnected) talkOrigin.current.focus();
    else talkFallback.current?.focus();
  }
  const draft = run.session.draft;
  const ids = draft?.kind === 'medicines' ? draft.medicineIds : [];
  const rack = run.scene.racks.find(({ id }) => id === rackId);
  const snapshot = operationSnapshot(run);
  const multipleRx = question.kind === 'prescription' && Boolean(question.answerMedicineIds);
  const limit = question.kind === 'otc' ? question.maxDistinctMedicines : multipleRx ? availableInventory(snapshot).size : 1;
  const pendingId = rack && pendingSlot !== undefined && !locked
    ? selectableSlot(snapshot, rack.id, pendingSlot) : undefined;
  const pendingMedicine = run.scene.catalog.find(({ id }) => id === pendingId);
  const atLimit = (question.kind === 'otc' || multipleRx) && Boolean(pendingId && !ids.includes(pendingId) && ids.length >= limit);
  const basket = question.kind === 'otc' ? '購物籃' : '藥袋';
  const taxonomy = mode === 'teacher' ? run.session.publication.edition.taxonomy : run.taxonomy;
  const indication = (id: string) => taxonomy?.indications.find((item) => item.id === id)?.label ?? id;
  const allergy = (id: string) => taxonomy?.drugClasses.find((item) => item.id === id)?.label ?? id;

  useLayoutEffect(() => {
    startHeading.current?.focus();
  }, []);

  useEffect(() => {
    if (!canChoose) return;
    const sample = () => {
      const seconds = readClock.current?.() ?? NaN;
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
  }, [canChoose]);

  function change(answer: StudentAnswer | null) {
    setMessage(dispatch({ type: 'draft', caseId: question.id, answer }));
  }
  function pickSlot(index: number) {
    if (!canChoose || !rack) return;
    const id = selectableSlot(snapshot, rack.id, index);
    if (id) setPendingSlot(index);
  }
  function closeLabel() {
    setPendingSlot(undefined);
  }
  function confirmSelection() {
    if (pendingId && !atLimit) change(addDraftMedicine(draft, pendingId, question));
    closeLabel();
  }
  function openRack(id?: RackId) {
    if (id && !answering) return;
    setHighlightedSlot(undefined);
    setPendingSlot(undefined);
    setRackId(id);
  }
  function camera(next: 'overview' | 'entrance') {
    setView(next);
    setReset((previous) => previous + 1);
  }

  return <div data-service-state={advancing.current ? 'next_or_finish' : locked ? 'submitted' : phase}>
    <p className="eyebrow">{mode === 'personal'
      ? run.experience === 'assessment' ? '固定考卷 · 我的藥局營業練習' : '隨機個人練習'
      : '教師指定藥局評量'}</p>
    <h1 ref={startHeading} tabIndex={-1}>{locked ? '服務完成' : answering ? '病人服務' : '接待病人'}</h1>
    <p>第 {runIndex + 1}／{operationCases(run).length} 題 · {question.kind === 'otc' ? 'OTC' : 'RX'}</p>
    {mode === 'personal' && <><p>
      預定 {run.session.plan.planned.otc + run.session.plan.planned.prescription} 題，
      實際 {run.session.plan.actual.otc + run.session.plan.actual.prescription} 題
    </p>{run.session.plan.diagnostics.length > 0 && <details>
      <summary>需要教師補充的教學資料</summary>
      <ul>{run.session.plan.diagnostics.map((item) => <li key={item.caseId}>
        {item.caseId}：{item.reason === 'feasibility_indeterminate' ? '缺少供應判斷資料' : '缺少可選藥品的評分資料'}
        {item.medicineIds.length > 0 && `（${item.medicineIds.map((id) => run.scene.catalog.find((m) => m.id === id)?.genericName ?? id).join('、')}）`}
      </li>)}</ul>
    </details>}</>}
    <div className="operation-grid">
      <div>
        <div className="actions operation-tools">
          {phase !== 'entering' && !locked &&
            <button ref={talkFallback} onClick={talk}>{answering ? '重看需求' : '與病人對話'}</button>}
          {rack && <button onClick={() => openRack()}>返回藥局總覽</button>}
          {!rack && <button onClick={() => camera('entrance')}>入口視角</button>}
          <button onClick={() => camera('overview')}>恢復預設視角</button>
        </div>
        <div ref={sceneFocus} tabIndex={-1}>
          <OperationSceneBoundary><Scene game={run.scene} rack={rack} reset={reset} view={view} onRack={openRack}
            highlightedSlot={highlightedSlot} onSlot={canChoose ? pickSlot : undefined}
            patient={{ entering: phase === 'entering', reducedMotion, onArrive: arrived,
              onTalk: talk, canTalk: phase !== 'entering' && !locked, talked: answering }} /></OperationSceneBoundary>
        </div>
        {!rack && answering && <nav className="position-list" aria-label="選擇藥架">
          {run.scene.racks.map(({ id, name }) =>
            <button key={id} onClick={() => openRack(id)}>{id}{name && ` · ${name}`}</button>)}
        </nav>}
      </div>
      <aside className="panel">
        {rack && <section aria-label="藥架目錄">
          <h2>{rack.id} 藥架目錄</h2>
          {Object.keys(rack.items).length === 0 ? <p>此藥架尚未上架藥品。</p> :
            <ul className="operation-catalog">{Object.entries(rack.items).map(([slot, id]) => {
              const item = run.scene.catalog.find((medicine) => medicine.id === id);
              if (!item) return null;
              const index = Number(slot);
              const selectable = Boolean(selectableSlot(snapshot, rack.id, index));
              return <li key={slot}>
                <button aria-pressed={highlightedSlot === index} onClick={() => setHighlightedSlot(index)}>
                  {run.mode === 'teacher' && item.image && <PackagePhoto image={item.image} />}
                  <strong>{item.brand || item.genericName}</strong>
                  {item.brand && <span>{item.genericName}</span>}
                  <span>{item.strength} · {formLabel(item.dosageFormId)}</span>
                  <span>第 {index + 1} 格{!selectable && ' · 不可選'}</span>
                </button>
              </li>;
            })}</ul>}
        </section>}
        {!answering && <p role="status">{phase === 'entering' ? '病人正走向服務櫃檯…' : '請與病人對話，確認後開始服務。'}</p>}
        {answering && <>
        <h2>{question.kind === 'otc' ? '病人需求' : '處方箋'}</h2>
        <p className={question.kind === 'prescription' ? 'operation-prompt prescription-sheet' : 'operation-prompt'}>
          {question.kind === 'prescription' && <strong aria-hidden="true">Rx</strong>}
          {question.prompt}
        </p>
        {question.kind === 'otc' && <>
          <p>需求：{question.requiredIndicationIds.map(indication).join('、')}</p>
          <p>過敏分類：{question.allergyDrugClassIds.map(allergy).join('、') || '未指定'}</p>
          <p>懷孕狀態：{{ yes: '是', no: '否', unknown: '未知' }[question.pregnancy]}</p>
        </>}
        <p>品項上限 {limit} · 目標 {question.targetSeconds} 秒</p>
        <p>經過 <output aria-label="作答秒數">{formatScore(displayElapsed)}</output> 秒</p>
        <label className="operation-patience" data-tone={
          displayElapsed >= question.targetSeconds ? (locked ? 'red' : 'expired') :
            displayElapsed >= question.targetSeconds * 0.8 ? 'red' : displayElapsed >= question.targetSeconds * 0.5 ? 'yellow' : 'green'
        }>病人耐心
          <progress max={question.targetSeconds}
            value={Math.max(0, question.targetSeconds - displayElapsed)} />
        </label>
        {!attempt && <>
          <h3>{basket}</h3>
          {draft?.kind === 'unavailable' ? <p>{decline}</p> : ids.length === 0 ? <p>尚未選藥。</p> :
            <ul aria-label="已選品項">{ids.map((id) => {
              const item = run.scene.catalog.find((medicine) => medicine.id === id);
              return <li key={id}>{item ? `${medicineDisplayName(item, item.brand)} · ${item.strength} · ${formLabel(item.dosageFormId)}` : id}
                <button onClick={() => change({ kind: 'medicines', medicineIds: ids.filter((itemId) => itemId !== id) })}
                  aria-label={`移除 ${item ? medicineDisplayName(item, item.brand) : id}`}>移除</button>
              </li>;
            })}</ul>}
          <div className="actions">
            {mode === 'personal' && <button onClick={() =>
              change(draft?.kind === 'unavailable' ? null : { kind: 'unavailable' })}>
              {draft?.kind === 'unavailable' ? '取消無法供應' : decline}
            </button>}
            <button className="primary" onClick={() => setMessage(dispatch({
              type: 'submit', caseId: question.id, elapsedSeconds: readClock.current?.() ?? NaN,
            }))}>提交答案</button>
          </div>
        </>}
        {message && <p role="alert">{message}</p>}
        {attempt && <>
          <p role="status">已完成這位病人的服務！</p>
          <button className="primary" onClick={() => {
            if (advancing.current) return;
            advancing.current = true;
            dispatch({ type: 'next', caseId: question.id });
          }}>
            {runIndex + 1 === operationCases(run).length ? '結束營業，查看成果' : '接待下一位'}
          </button>
        </>}
        </>}
      </aside>
    </div>
    {pendingMedicine && <MedicineLabel medicine={pendingMedicine} atLimit={atLimit}
      onCancel={closeLabel} onConfirm={confirmSelection} restoreFocus={() => sceneFocus.current?.focus()} />}
    {dialogueOpen && <dialog ref={patientDialog} className="medicine-label patient-dialog" aria-labelledby="patient-dialog-title"
      onCancel={(event) => { event.preventDefault(); closePatient(); }}>
      <h2 id="patient-dialog-title">{dialogue.name}</h2>
      <p className="patient-speech">{dialogue.speech}</p>
      {!answering && <button onClick={() => closePatient()}>稍後</button>}
      <button className="primary" onClick={() => closePatient(true)}>{answering ? '返回服務' : '了解需求，開始服務'}</button>
    </dialog>}
  </div>;
}

class OperationSceneBoundary extends Component<{ children: ReactNode }, { unavailable: boolean }> {
  state = { unavailable: false };

  static getDerivedStateFromError() {
    return { unavailable: true };
  }

  render() {
    return this.state.unavailable
      ? <p role="status">無法顯示 3D 藥局。仍可與病人對話、查看需求和使用適用的無法供應選項。</p>
      : this.props.children;
  }
}

function MedicineLabel({ medicine, atLimit, onCancel, onConfirm, restoreFocus }: {
  medicine: Medicine;
  atLimit: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  restoreFocus: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus();
    return () => element.close();
  }, []);

  function finish(action: () => void) {
    dialog.current?.close();
    restoreFocus();
    action();
  }

  return <dialog ref={dialog} className="medicine-label" aria-labelledby="medicine-label-title"
    onCancel={(event) => { event.preventDefault(); finish(onCancel); }}>
    <h2 id="medicine-label-title">藥品標籤</h2>
    <dl>
      <dt>學名 Generic Name</dt><dd>{medicine.genericName}</dd>
      {medicine.brand && <><dt>商品名 Brand Name</dt><dd>{medicine.brand}</dd></>}
      <dt>劑量 Strength</dt><dd>{medicine.strength}</dd>
      <dt>劑型 Dosage Form</dt><dd>{formLabel(medicine.dosageFormId)}</dd>
    </dl>
    {atLimit && <p role="status">購物籃已達本題品項上限。請先移除一項。</p>}
    <div className="actions">
      <button ref={cancel} onClick={() => finish(onCancel)}>取消</button>
      <button className="primary" disabled={atLimit} onClick={() => finish(onConfirm)}>確定選擇</button>
    </div>
  </dialog>;
}

function PackagePhoto({ image }: { image: string }) {
  return <img key={image} className="operation-package-photo" src={image} alt="" loading="lazy" decoding="async"
    onError={event => { event.currentTarget.hidden = true; }} />;
}
