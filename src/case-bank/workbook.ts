import { applyCaseUpdate, latestCases } from './latest';
import { evaluateFeasibility } from '../simulation/engine';
import { c05Positions } from '../c05';
import { forms, slots } from '../model';
import { caseTeaching, practiceModes, practiceModeLabels, difficultyLevels, type PracticeMode, type CaseTeachingMetadata, type MedicineReference, type PharmacySnapshot, type SimulationCase } from '../simulation/model';
import { validateDraftCases, stableId, type Assessment, type Bank, type Dictionary, type Revision } from './model';
import { normalizeCode, safeManifest } from '../teaching';

export const sheetNames = ['01_案例編輯', '02_藥品資料', '03_教師藥局', '04_課程設定'] as const;
export const headers = [
  '案例編號|題型|病人稱呼|病人對話|題目／處方內容|教師解析|目標秒數|個人練習開放|OTC 需求|OTC 過敏分類|懷孕狀態|OTC 最大種類數|RX 正確藥品|審核狀態|案例標題',
  '藥品 ID|英文學名|商品名|劑量|劑型|藥理分類|適應症|懷孕安全代碼|教師備註|審核狀態',
  '教師版本名稱|藥架|格位|藥品|是否可選',
  '設定|內容|案例編號|個人順序|教師順序',
].map((row) => row.split('|'));

export const teachingHeaders = ['案例用途', '疾病主題', '難易度', '教材關聯'];

type Cell = string | number | boolean | Date | null | undefined;
export type Sheet = { sheet: string; data: Cell[][] };
export type Mode = 'full' | 'incremental';
export interface Issue {
  sheet: string; row: number; field: string;
  kind: 'format' | 'duplicate' | 'medicine' | 'taxonomy' | 'answer';
  reason: string; fix: string;
}
const rowValues = (sheet: Sheet | undefined, width: number) =>
  (sheet?.data ?? []).slice(1).map((cells, index) => ({ cells: cells.slice(0, width), row: index + 2 }))
    .filter(({ cells }) => cells.some((cell) => cell !== null && cell !== undefined && cell !== ''));
const value = (cell: Cell) => typeof cell === 'string' ? cell.trim() : '';
const rawText = (cell: Cell) => value(cell) ? String(cell) : '';
const empty = (cell: Cell) => cell == null || (typeof cell === 'string' && !cell.trim());
const positive = (cell: Cell) => typeof cell === 'number' && Number.isFinite(cell) && cell > 0;
const integer = (cell: Cell) => positive(cell) && Number.isSafeInteger(cell);
const statuses = ['DEMO', '待審核', '已核准'];
const formsById = new Set(forms.map(([id]) => id as string));
const courseLabels = ['教材名稱', '教師版本', '個人練習版本', '案例來源版本', '個人 OTC 題數', '個人 RX 題數', '教師測試代碼', '教材審核狀態'];

export function inspectWorkbook(sheets: Sheet[], mode: Mode, dictionary: Dictionary, bank: Bank, options: {
  publishedIds?: readonly string[];
  publishedRevisions?: readonly Revision[];
  updateExisting?: boolean;
  createRevisions?: boolean;
  publishedCodes?: readonly string[];
  publishedVersions?: readonly string[];
} = {}) {
  const issues: Issue[] = [];
  const error = (sheet: string, row: number, field: string, kind: Issue['kind'], reason: string, fix: string) =>
    issues.push({ sheet, row, field, kind, reason, fix });
  const expected = mode === 'full' ? [...sheetNames] : [sheetNames[0], sheetNames[1]];
  if (sheets.length !== expected.length || expected.some((name, i) => sheets[i]?.sheet !== name))
    error('活頁簿', 1, '工作表', 'format', '工作表名稱或順序不符。', '請使用所選匯入模式的 Excel 範本。');
  const byName = new Map(sheets.map((sheet) => [sheet.sheet, sheet]));
  for (const [i, name] of expected.entries()) {
    if (headers[i].some((title, column) => {
      const actual = byName.get(name)?.data[0]?.[column];
      const legacyPatientHeader = i === 0 && (column === 2 || column === 3) &&
        (actual === '病患稱呼' || actual === '病患對話');
      return actual !== title && !legacyPatientHeader;
    }))
      error(name, 1, '欄位標題', 'format', '欄位標題不符。', '保留原始範本表頭。');
  }
  const [cn, mn, rn, sn] = sheetNames;
  const course = byName.get(sn);
  const indicationIds = new Set(dictionary.indications.filter((term) => term.status === 'active').map(({ id }) => id));
  const classIds = new Set(dictionary.drugClasses.filter((term) => term.status === 'active').map(({ id }) => id));
  const medicines = new Map(bank.medicines.map((item) => [item.id, item]));
  const workbookMedicineIds = new Set<string>();
  const brands = { ...bank.brands };
  const inputMedicineById = new Map<string, MedicineReference>();
  const importedMedicines = rowValues(byName.get(mn), headers[1].length);
  const originalWidth = headers[0].length;
  const extraHeaders = byName.get(cn)?.data[0]?.slice(originalWidth, originalWidth + teachingHeaders.length) ?? [];
  const extended = extraHeaders.some((cell) => !empty(cell));
  if (extended && (mode !== 'incremental' || teachingHeaders.some((title, index) => extraHeaders[index] !== title)))
    error(cn, 1, '案例分類欄位', 'format', '新增欄位表頭不符。', '下載新版兩表範本或保留舊版欄位。');
  const importedCases = rowValues(byName.get(cn), originalWidth + (extended ? teachingHeaders.length : 0));
  const existing = latestCases([...bank.revisions, ...(options.publishedRevisions ?? [])]);
  const inputCaseIds = new Set<string>();
  const existingCaseIds = new Set([...bank.revisions.map(({ caseId }) => caseId), ...(options.publishedIds ?? []), ...(options.publishedRevisions ?? []).map(({ caseId }) => caseId)]);

  function terms(cell: Cell, allowed: ReadonlySet<string>, sheet: string, row: number, field: string, kind: 'taxonomy' | 'medicine', required: boolean) {
    const ids = empty(cell) ? [] : String(cell).split(';').map((id) => id.trim());
    if ((required && !ids.length) || ids.some((id) => !id) || new Set(ids).size !== ids.length)
      error(sheet, row, field, kind === 'medicine' ? 'answer' : kind, '內容缺漏、含空項或重複 ID。', '填寫唯一 ID，以半形分號分隔且勿加尾端分號。');
    for (const id of ids.filter(Boolean)) if (!allowed.has(id))
      error(sheet, row, field, kind, '找不到有效代碼：' + id, '確認大小寫並向教師核對版本化字典或藥品資料表。');
    return ids;
  }

  for (const { cells, row } of importedMedicines) {
    const [key, name, brand, strength, form, drugClass, tags, safety, , status] = cells;
    const id = value(key);
    if (!stableId.test(id)) error(mn, row, '藥品 ID', 'format', '藥品 ID 格式不正確。', '使用英數、底線或連字號。');
    if (workbookMedicineIds.has(id)) error(mn, row, '藥品 ID', 'duplicate', '藥品 ID 在工作簿中重複：' + id, '每個藥品 ID 保留一列。');
    workbookMedicineIds.add(id);
    if (!value(name)) error(mn, row, '英文學名', 'format', '缺少英文學名。', '填寫經確認的學名。');
    if (!value(strength)) error(mn, row, '劑量', 'format', '缺少劑量。', '填寫經確認的劑量。');
    if (!formsById.has(value(form))) error(mn, row, '劑型', 'format', '劑型無效。', '使用範本中的劑型 ID。');
    if (!classIds.has(value(drugClass))) error(mn, row, '藥理分類', 'taxonomy', '找不到有效分類：' + value(drugClass), '請教師核准正式分類後再匯入。');
    if (!['allowed', 'contraindicated', 'review', 'unknown'].includes(value(safety)))
      error(mn, row, '懷孕安全代碼', 'format', '安全代碼無效。', '填寫教師確認的安全代碼。');
    if (!statuses.includes(value(status))) error(mn, row, '審核狀態', 'format', '審核狀態不正確。', '使用 DEMO、待審核或已核准。');
    const medicine: MedicineReference = {
      id, genericName: rawText(name), strength: rawText(strength), dosageFormId: value(form),
      drugClassId: value(drugClass), pregnancyStatus: value(safety) as MedicineReference['pregnancyStatus'],
      indicationIds: value(tags) === '無' ? [] : terms(tags, indicationIds, mn, row, '適應症', 'taxonomy', true),
    };
    inputMedicineById.set(id, medicine);
    const previous = medicines.get(id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(medicine))
      error(mn, row, '藥品 ID', 'duplicate', '藥品 ID 已存在且資料不同：' + id, '保留同一筆內容，或替新藥品建立新 ID。');
    else medicines.set(id, medicine);
    if (options.updateExisting && value(brand) && Object.hasOwn(brands, id) && brands[id] !== value(brand))
      error(mn, row, '商品名', 'duplicate', '同一藥品的商品名已有不同內容。', '保留既有商品名或使用新藥品 ID。');
    if (value(brand)) Object.defineProperty(brands, id, { value: value(brand), enumerable: true, configurable: true, writable: true });
  }

  const allMedicineIds = new Set([...medicines.keys(), ...workbookMedicineIds]);
  const previews: { row: number; id: string; title: string; valid: boolean }[] = [];
  const revisions: Revision[] = [];
  const now = new Date().toISOString();
  const located = new Map<string, { row: number; question: SimulationCase }>();
  for (const { row, cells } of importedCases) {
    const before = issues.length;
    const [key, type, patient, speech, prompt, explanation, seconds, open, needs, allergies, pregnancy, cap, rx, _legacyReview, title, modesCell, topicCell, difficultyCell, codesCell] = cells;
    const id = value(key);
    if (!stableId.test(id)) error(cn, row, '案例編號', 'format', '案例 ID 格式不正確。', '填寫英數、底線或連字號。');
    if (inputCaseIds.has(id) || (!options.updateExisting && !options.createRevisions && existingCaseIds.has(id)))
      error(cn, row, '案例編號', 'duplicate', '案例 ID 重複：' + id, '改用新 ID；若要修訂既有案例，請在題庫建立新修訂。');
    inputCaseIds.add(id);
    const kind = value(type);
    if (!['OTC', 'RX'].includes(kind)) error(cn, row, '題型', 'format', '題型不正確。', '填寫 OTC 或 RX。');
    for (const [field, cell] of [['案例標題', title], ['題目／處方內容', prompt], ['教師解析', explanation]] as const)
      if (!value(cell)) error(cn, row, field, 'format', '必填欄位缺少文字。', '填寫教師確認的內容。');
    if (!positive(seconds)) error(cn, row, '目標秒數', 'format', '目標秒數須大於零。', '輸入正數。');
    if (!['是', '否'].includes(value(open))) error(cn, row, '個人練習開放', 'format', '開放狀態無效。', '填寫是或否。');
    // The legacy case review column remains in old workbooks for positional
    // compatibility. Its value is intentionally ignored.
    if (Boolean(value(patient)) !== Boolean(value(speech))) error(cn, row, '病人對話', 'format', '病人稱呼與對話須同時填寫。', '兩欄一起填寫或一起留空。');
    const previous = existing.get(id)?.question;
    if (previous?.kind === 'otc' && previous.reviewedAnswerMedicineIds)
      error(cn, row, '案例編號', 'format', '單品核對案例不可由通用 Excel 覆寫。', '請在案例題庫直接編輯單品答案。');
    let teaching: CaseTeachingMetadata | undefined;
    if (extended) {
      const modeValues = value(modesCell) === '無' ? [] : value(modesCell).split(';').map((entry) => entry.trim());
      const modes = modeValues.map((entry) => practiceModes.find((mode) => mode === entry || practiceModeLabels[mode] === entry));
      if (modes.some((mode) => !mode) || new Set(modes).size !== modes.length || !value(modesCell))
        error(cn, row, '案例用途', 'format', '用途無效、重複或空白。', '填寫三種用途名稱，半形分號分隔，或填無。');
      const difficulty = value(difficultyCell);
      if (difficulty && !difficultyLevels.includes(difficulty as typeof difficultyLevels[number]))
        error(cn, row, '難易度', 'format', '難易度無效。', '填基礎、中階、進階或留空。');
      const codes = value(codesCell) ? value(codesCell).split(';').map((code) => code.trim().toUpperCase()) : [];
      if (codes.some((code) => !/^[A-Z0-9]{6}$/.test(code)) || new Set(codes).size !== codes.length)
        error(cn, row, '教材關聯', 'format', '教材代碼無效或重複。', '填六位英數代碼，半形分號分隔。');
      if (modes.includes('random-practice') !== (value(open) === '是'))
        error(cn, row, '案例用途', 'format', '與個人練習開放不一致。', '若包含個人隨機練習，個人練習開放須填是。');
      teaching = { modes: modes.filter((mode): mode is PracticeMode => !!mode), diseaseTopic: value(topicCell),
        difficulty: difficulty as CaseTeachingMetadata['difficulty'], teachingCodes: codes };
    } else if (previous?.teaching) {
      // Older import templates must not erase the newer classification or exam routing.
      const metadata = caseTeaching(previous);
      teaching = { ...metadata, modes: [...metadata.modes.filter((mode) => mode !== 'random-practice'),
        ...(value(open) === '是' ? ['random-practice' as const] : [])] };
    }
    const common = { id, title: rawText(title), prompt: rawText(prompt), explanation: rawText(explanation), targetSeconds: Number(seconds), allowPersonalPractice: value(open) === '是', ...(teaching && { teaching }) };
    let question: SimulationCase;
    if (kind === 'RX') {
      if ([needs, allergies, pregnancy, cap].some((cell) => !empty(cell))) error(cn, row, 'OTC 欄位', 'answer', 'RX 不使用 OTC 答案欄。', '清空 OTC 答案欄。');
      question = { ...common, kind: 'prescription', answerMedicineIds: terms(rx, allMedicineIds, cn, row, 'RX 正確藥品', 'medicine', true) };
    } else {
      if (!empty(rx)) error(cn, row, 'RX 正確藥品', 'answer', 'OTC 不使用 RX 正確藥品。', '清空 M 欄。');
      const pregnancyValues = new Map([['是', 'yes'], ['否', 'no'], ['未知', 'unknown']] as const);
      const state = pregnancyValues.get(value(pregnancy) as '是' | '否' | '未知');
      if (!state) error(cn, row, '懷孕狀態', 'answer', '懷孕狀態不正確。', '填寫是、否或未知。');
      if (!integer(cap)) error(cn, row, 'OTC 最大種類數', 'answer', '品項上限須為正整數。', '填寫正整數。');
      question = { ...common, kind: 'otc', pregnancy: state ?? 'unknown', maxDistinctMedicines: Number(cap),
        requiredIndicationIds: terms(needs, indicationIds, cn, row, 'OTC 需求', 'taxonomy', true),
        allergyDrugClassIds: terms(allergies, classIds, cn, row, 'OTC 過敏分類', 'taxonomy', false) };
    }
    located.set(id, { row, question });
    const valid = issues.length === before;
    previews.push({ row, id, title: value(title), valid });
    if (valid) revisions.push({
      caseId: id, revisionId: crypto.randomUUID(), question, taxonomyVersion: dictionary.version,
      stage: 'draft', status: 'active', createdAt: now, updatedAt: now,
      dialogue: value(patient) && value(speech) ? { name: rawText(patient), speech: rawText(speech) } : undefined,
    });
  }
  if (!importedCases.length) error(cn, 2, '案例編號', 'format', '工作簿沒有案例。', '至少填寫一筆案例。');

  let assessment: Assessment | undefined;
  if (mode === 'full') {
    const values = courseLabels.map((label, i) => {
      const cells = course?.data[i + 1];
      if (cells?.[0] !== label || empty(cells[1])) error(sn, i + 2, label, 'format', '缺少設定或設定列位移動。', '依範本原列填寫。');
      return cells?.[1];
    });
    const version = value(values[1]);
    const code = value(values[6]).toUpperCase();
    if (!safeManifest('versions/' + version + '.json')) error(sn, 3, '教師版本', 'format', '版本格式無效。', '使用小寫英數與連字號。');
    try { normalizeCode(code); } catch { error(sn, 8, '教師測試代碼', 'format', '代碼格式無效。', '使用六位英數混合代碼。'); }
    if (options.publishedCodes?.includes(code) || bank.assessments.some((item) => item.code.toUpperCase() === code))
      error(sn, 8, '教師測試代碼', 'duplicate', '教師代碼已使用：' + code, '選擇新的教師代碼。');
    if (options.publishedVersions?.includes(version) || bank.assessments.some((item) => item.version === version))
      error(sn, 3, '教師版本', 'duplicate', '教師版本已使用：' + version, '選擇新的版本 ID。');
    const rackMap = new Map<string, PharmacySnapshot['racks'][number]['placements'][number][]>();
    for (const { cells, row } of rowValues(byName.get(rn), 5)) {
      const [named, rack, slot, medicine, selectable] = cells;
      const rackId = value(rack);
      const medicineId = value(medicine);
      if (value(named) !== version) error(rn, row, '教師版本名稱', 'format', '與課程設定不符。', '比對第 04 表的教師版本。');
      if (!c05Positions.some((item) => item.id === rackId)) error(rn, row, '藥架', 'format', '找不到 C-05 藥架。', '選擇有效的 C-05 藥架。');
      if (!integer(slot) || Number(slot) > slots.length) error(rn, row, '格位', 'format', '格位不存在。', '填寫 1 到 ' + slots.length + '。');
      if (!allMedicineIds.has(medicineId)) error(rn, row, '藥品', 'medicine', '找不到藥品：' + medicineId, '填寫第 02 表的藥品 ID。');
      if (!['是', '否'].includes(value(selectable))) error(rn, row, '是否可選', 'format', '可選狀態無效。', '填寫是或否。');
      const placements = rackMap.get(rackId) ?? [];
      if (placements.some((item) => item.slotIndex === Number(slot) - 1))
        error(rn, row, '格位', 'duplicate', '同一格位重複上架。', '每格只設定一件藥品。');
      placements.push({ slotIndex: Number(slot) - 1, medicineId, selectable: value(selectable) === '是' });
      rackMap.set(rackId, placements);
    }
    const racks = [...rackMap].map(([rackId, placements]) => ({ rackId, placements }));
    const order = [new Map<number, string>(), new Map<number, string>()];
    const scheduled = new Set<string>();
    for (const { cells, row } of rowValues({ sheet: sn, data: (course?.data ?? []).map((cells) => cells.slice(2, 5)) }, 3)) {
      const id = value(cells[0]);
      if (!inputCaseIds.has(id)) error(sn, row, '案例編號', 'format', '找不到案例：' + id, '填寫第 01 表的案例 ID。');
      if (scheduled.has(id)) error(sn, row, '案例編號', 'duplicate', '案例出題順序重複。', '每個案例保留一列。');
      scheduled.add(id);
      for (const [i, field] of ['個人順序', '教師順序'].entries()) {
        const position = cells[i + 1];
        if (empty(position)) continue;
        if (!integer(position) || order[i].has(Number(position))) error(sn, row, field, 'duplicate', '順序須為不重複的正整數。', '重新核對順序。');
        if (i === 0 && located.get(id)?.question.allowPersonalPractice === false)
          error(sn, row, field, 'format', '案例未開放個人練習。', '清空個人順序或確認開放設定。');
        order[i].set(Number(position), id);
      }
    }
    const teacherIds = [...order[1]].sort(([a], [b]) => a - b).map(([, id]) => id);
    if (!teacherIds.length) error(sn, 2, '教師順序', 'format', '沒有教師評量案例。', '至少設定一題。');
    for (const [i, kind] of ['otc', 'prescription'].entries()) {
      const wanted = values[4 + i];
      const actual = [...order[0].values()].filter((id) => located.get(id)?.question.kind === kind).length;
      if (wanted !== actual) error(sn, 6 + i, courseLabels[4 + i], 'format', '題數與個人順序不符。', '核對 Excel 內的題數。');
    }
    const stockIds = new Set(racks.flatMap(({ placements }) => placements.filter((item) => item.selectable).map((item) => item.medicineId)));
    for (const id of teacherIds) {
      const target = located.get(id);
      if (target?.question.kind !== 'prescription') continue;
      // Availability uses the same normalized three-field groups and distinct stock IDs as the scoring engine.
      const dictionaryStock = [...new Map([...medicines, ...inputMedicineById]).values()];
      const result = evaluateFeasibility(target.question, { source: 'teacher', layoutVersion: 'c05', medicines: dictionaryStock, racks });
      if (result.status === 'unsolvable') for (const missing of result.missingMedicineIds ?? [])
        error(cn, target.row, 'RX 正確藥品', 'answer', id + ' 缺少可選藥品：' + missing, '核對教師藥局格位與是否可選。');
    }
    if (!stockIds.size) error(rn, 2, '是否可選', 'medicine', '教師藥局沒有可選藥品。', '至少安排一件可選藥品。');
    assessment = { name: value(values[0]), code, version, selected: teacherIds.flatMap((id) => {
      const item = revisions.find((row) => row.caseId === id);
      return item ? [item.caseId + '/' + item.revisionId] : [];
    }), racks, active: true };
  }

  const previous = latestCases([...bank.revisions, ...(options.publishedRevisions ?? [])]);
  let updated = bank.revisions;
  const updates = revisions.map((row) => {
    if (!options.updateExisting) return { caseId: row.caseId, action: '新增' };
    const old = previous.get(row.caseId);
    const result = applyCaseUpdate({ ...bank, revisions: updated }, row, old);
    updated = result.revisions;
    const labels: Record<string, string> = {
      title: '標題', prompt: '題目', explanation: '教師解析', targetSeconds: '目標秒數',
      allowPersonalPractice: '個人練習', teaching: '案例用途／疾病主題／難易度／教材關聯', kind: '題型', pregnancy: '懷孕', maxDistinctMedicines: '品項上限',
      requiredIndicationIds: '適應症', allergyDrugClassIds: '過敏分類',
      answerMedicineId: 'RX 正確藥品（舊）', answerMedicineIds: 'RX 正確藥品',
    };
    const before = new Map(Object.entries(old?.question ?? {}));
    const after = new Map(Object.entries(row.question));
    const entries = [...new Set([...before.keys(), ...after.keys()])].map((key) => [labels[key] ?? key, before.get(key), after.get(key)]);
    const differences = old ? [...entries, ['病人對話', old.dialogue, row.dialogue],
      ['分類版本', old.taxonomyVersion, row.taxonomyVersion]]
      .filter(([, from, to]) => JSON.stringify(from) !== JSON.stringify(to))
      .map(([field, from, to]) => ({ field: String(field), from: from == null ? '空白' : JSON.stringify(from), to: to == null ? '空白' : JSON.stringify(to) })) : [];
    return { caseId: row.caseId, action: result.result, differences };
  });
  const next: Bank = {
    ...bank, updatedAt: now, revisions: options.updateExisting ? updated : [...bank.revisions, ...revisions], medicines: [...medicines.values()],
    brands, assessments: assessment ? [...bank.assessments, assessment] : bank.assessments,
  };
  if (!issues.length) {
    try {
      validateDraftCases(revisions, next.medicines, dictionary);
      if (assessment) {
        for (const { question, caseId } of revisions.filter((item) => assessment!.selected.includes(item.caseId + '/' + item.revisionId))) {
          const result = evaluateFeasibility(question, { source: 'teacher', layoutVersion: 'c05', medicines: next.medicines, racks: assessment.racks });
          if (result.status !== 'solvable') {
            const row = located.get(caseId)!.row;
            error(cn, row, '教師藥局可解性', 'answer', caseId + ' 無完整可選作答組合。', '核對庫存、答題需求及安全欄位。');
          }
        }
      }
    } catch (exception) { error('活頁簿', 1, '資料驗證', 'format', String(exception), '檢查工作簿內容。'); }
  }
  const affectedIds = new Set(updates.filter(({ action }) => action !== '略過').map(({ caseId }) => caseId));
  const affectedAssessments = bank.assessments.filter((item) => (item.selectedCaseIds ?? item.selected.map((key) => key.split('/')[0]))
    .some((id) => affectedIds.has(id))).map((item) => ({ name: item.name, code: item.code, version: item.version }));
  return { issues, previews, updates, affectedAssessments, count: importedCases.length,
    existingCount: previews.filter(({ id }) => existingCaseIds.has(id)).length,
    newCount: previews.filter(({ id }) => id && !existingCaseIds.has(id)).length, next: issues.length ? undefined : next };
}
