import { identity } from '../model';
const productIdentity = ({ genericName, strength, dosageFormId }: ReviewProduct) => identity({ genericName, strength, dosageFormId });
import { caseTeaching } from '../simulation/model';
import { latestCases } from './latest';
import { type Bank, type Dictionary, type Revision } from './model';
import { draftExplanation, type ReviewCase, type ReviewProduct } from './otc-review';

/** Only use an actual catalog record with the exact authored medicine identity. */
export function matchReviewProduct(bank: Bank, product: ReviewProduct) {
  const id = product.id.replace(':', '-');
  const exact = bank.medicines.find((medicine) => medicine.id === id && identity(medicine) === productIdentity(product));
  if (exact) return exact;
  const matches = bank.medicines.filter((medicine) => identity(medicine) === productIdentity(product) &&
    bank.brands[medicine.id]?.trim() === product.brand.trim());
  return matches.length === 1 ? matches[0] : undefined;
}

/** A pending equivalent brand must be explicitly reviewed together; no RX or unsafe product is offered. */
export function reviewAnswerCandidates(source: ReviewCase) {
  const eligible = new Set(source.products.filter((item) => ['preferred', 'alternative'].includes(item.verdict) && item.classification !== 'RX').map(productIdentity));
  return source.products.filter((item) => item.classification !== 'RX' &&
    (['preferred', 'alternative'].includes(item.verdict) || (item.verdict === 'review' && eligible.has(productIdentity(item)))));
}

export function createReviewedPracticeCase(bank: Bank, source: ReviewCase, selected: readonly string[],
  dictionary: Dictionary, now: string, revisionId: string, published: readonly Revision[] = [],
  pregnancy: 'yes' | 'no' | 'unknown' = source.id === 'WA-D02' ? 'unknown' : 'no'): Revision {
  if (latestCases([...bank.revisions, ...published]).has(source.id)) throw new Error('案例已存在，請在案例題庫編輯：' + source.id);
  if (!selected.length || new Set(selected).size !== selected.length) throw new Error('請至少確認一項合適產品。');
  const products = selected.map((id) => {
    const product = source.products.find((item) => item.id === id);
    if (!product || !reviewAnswerCandidates(source).some((item) => item.id === id))
      throw new Error('不可將未核准或不適合的品項設定為答案：' + id);
    return product;
  });
  const identities = new Set(products.map(productIdentity));
  if (source.products.some((product) => identities.has(productIdentity(product)) && !selected.includes(product.id) &&
    ['unsafe', 'notfit', 'review'].includes(product.verdict)))
    throw new Error('相同成分、劑量與劑型包含待核對或不適合的其他產品，須明確核對等價品牌後一併確認；若不適合則不可匯入此答案。');
  const medicines = products.map((product) => {
    const matched = matchReviewProduct(bank, product);
    if (!matched || matched.indicationIds === undefined || !matched.drugClassId || !matched.pregnancyStatus)
      throw new Error('共用藥品資料缺少或尚未完成分類：' + product.id);
    return matched.id;
  });
  const labels = products.map(({ brand }) => brand).join('、');
  const question: Revision['question'] = {
    id: source.id, kind: 'otc', title: source.title, prompt: source.prompt,
    explanation: `本題經教師確認的合適品項：${labels}。本題以單一產品選藥準確率與時間計分；條件式品項僅在教師將其列入本題合適品項時計為正確；以下為原教材解析。\n` + draftExplanation(source),
    targetSeconds: 60, allowPersonalPractice: true, requiredIndicationIds: [],
    reviewedAnswerMedicineIds: [...new Set(medicines)], allergyDrugClassIds: [], pregnancy, maxDistinctMedicines: 1,
    teaching: { modes: ['random-practice'], diseaseTopic: source.theme.split(' / ').at(-1) ?? source.theme, difficulty: '', teachingCodes: [source.code] },
  };
  if (!caseTeaching(question).modes.includes('random-practice')) throw new Error('個人練習用途不正確。');
  return { caseId: source.id, revisionId, question, taxonomyVersion: dictionary.version, status: 'active', stage: 'draft', createdAt: now, updatedAt: now };
}
