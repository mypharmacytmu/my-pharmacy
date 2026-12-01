export interface PatientDialogue { name: string; speech: string }

export interface DialoguePresentation {
  personalSourceVersion: string;
  teacherVersion: string;
  cases: Record<string, PatientDialogue>;
  teacherBrands: Record<string, string>;
}

export function validateDialogue(value: unknown): DialoguePresentation {
  if (!value || typeof value !== 'object') throw new Error('無效的對話資料');
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1 || typeof record.personalSourceVersion !== 'string' ||
      typeof record.teacherVersion !== 'string' || !record.cases || typeof record.cases !== 'object' ||
      Array.isArray(record.cases)) throw new Error('無效的對話資料版本');
  const cases = Object.fromEntries(Object.entries(record.cases).map(([id, item]) => {
    const row = item as Partial<PatientDialogue> | null;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id) || !row || typeof row.name !== 'string' || !row.name.trim() ||
        typeof row.speech !== 'string' || !row.speech.trim()) throw new Error('無效的案例對話');
    return [id, { name: row.name, speech: row.speech }];
  }));
  const brands = record.teacherBrands ?? {};
  if (typeof brands !== 'object' || Array.isArray(brands)) throw new Error('無效的商品名展示資料');
  const teacherBrands = Object.fromEntries(Object.entries(brands).map(([id, name]) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id) || typeof name !== 'string' || !name.trim()) {
      throw new Error('無效的商品名展示資料');
    }
    return [id, name];
  }));
  return { personalSourceVersion: record.personalSourceVersion, teacherVersion: record.teacherVersion, cases, teacherBrands };
}

export const fallbackDialogue = {
  name: '病患',
  speech: '您好，想請藥師幫忙。請先查看我的需求。',
};
