import { expect, test } from 'vitest';
import { parseExplanation, renderExplanationText } from '../src/operation/explanation';
import { draftExplanation, reviewCases } from '../src/case-bank/otc-review';

test('legacy explanation remains teacher text without invented sources', () => {
  expect(parseExplanation('示範解析\n不可作為實際用藥建議')).toEqual({ text:'示範解析\n不可作為實際用藥建議', references:[] });
});
test('citation extraction uses only explicitly authored HTTPS links, with deduplication', () => {
  const parsed = parseExplanation('指引依據\n參考文獻：Guideline | https://example.com/guide\n參考文獻：Duplicate | https://example.com/guide\n參考文獻：Unsafe | javascript:alert(1)\n參考文獻：Bad | https://user:pass@example.com/');
  expect(parsed.references).toEqual([{label:'Guideline',url:'https://example.com/guide'}]);
  expect(parsed.text).toContain('javascript:alert(1)');
  expect(parsed.text).toContain('https://user:pass@example.com/');
  expect(renderExplanationText(parsed)).toContain('Guideline — https://example.com/guide');
});
test('all draft cases supply the authored clinical explanation and sources but do not publish', () => {
  for (const row of reviewCases) {
    const parsed = parseExplanation(draftExplanation(row));
    expect(parsed.text).toContain('Patient Counseling：');
    expect(parsed.references).toHaveLength(row.sources.length);
  }
  const ar = reviewCases.find(c=>c.id==='AR-D01')!;
  expect(parseExplanation(draftExplanation(ar)).text).toContain('Recommendation 6');
});
