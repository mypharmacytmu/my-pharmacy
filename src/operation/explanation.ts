export interface ExplanationReference { label: string; url: string }
export interface ParsedExplanation { text: string; references: ExplanationReference[] }

/** The existing explanation field is the immutable published source. Plain legacy
 * explanations work unchanged; optional citation lines use one explicit format. */
export function parseExplanation(value: string): ParsedExplanation {
  const body: string[] = [];
  const references: ExplanationReference[] = [];
  const seen = new Set<string>();
  for (const line of value.split(/\r?\n/)) {
    const match = /^參考文獻[：:]\s*(.+?)\s*\|\s*(https:\/\/\S+)\s*$/.exec(line);
    if (match) {
      try {
        const url = new URL(match[2]);
        if (url.protocol === 'https:' && !url.username && !url.password) {
          if (!seen.has(url.href)) {
            references.push({ label: match[1].trim(), url: url.href });
            seen.add(url.href);
          }
          continue;
        }
      } catch { /* keep malformed citations as plain teacher-authored text */ }
    }
    body.push(line);
  }
  return { text: body.join('\n').trim(), references };
}

export function renderExplanationText(explanation: ParsedExplanation) {
  return [
    explanation.text,
    ...explanation.references.map(({label,url}, i) => `參考文獻 ${i+1}：${label} — ${url}`),
  ].filter(Boolean).join('\n');
}
