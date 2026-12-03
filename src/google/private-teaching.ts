import { blobDataUrl, validDataImage } from '../images';
import type { Medicine } from '../model';
import { fetchGoogle } from './http';
import { uploadDraftMedicineImage } from './drive';
import { googleSession } from './session';
import { recordsByRange, SheetsClient } from './sheets';

export interface CloudTeachingTheme { id: string; title: string; code: string; ids: string[] }
export interface CloudTeachingDraft { catalog: Medicine[]; themes: CloudTeachingTheme[] }
const imageState = new Map<string, { fileId: string; dataUrl: string }>();
let loadedGeneration = '';

export const draftImageFileId = (medicineId: string) => imageState.get(medicineId)?.fileId;

export async function readCloudTeachingDraft(): Promise<CloudTeachingDraft> {
  const session = googleSession();
  if (!session) throw new Error('請先登入 Google 教師帳號。');
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const tables = recordsByRange(await client.batchGet(['meta!A:D', 'teaching_medicines!A:N', 'teaching_topics!A:F', 'teaching_topic_medicines!A:D']));
  const generation = [...(tables.get('meta') ?? [])].reverse().find((row) => row.key === 'teaching_generation')?.value;
  loadedGeneration = generation ? String(generation) : '';
  if (!generation) return { catalog: [], themes: [] };
  const rows = (name: string) => (tables.get(name) ?? []).filter((row) => row.generation_id === generation);
  const catalog = await Promise.all(rows('teaching_medicines').map(async (row) => {
    const id = String(row.medicine_id); const fileId = String(row.drive_file_id ?? '');
    let image: string | undefined;
    if (fileId) {
      const response = await fetchGoogle(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { authorization: `Bearer ${session.accessToken}` } });
      image = await blobDataUrl(await response.blob()); imageState.set(id, { fileId, dataUrl: image });
    }
    return { id, genericName: String(row.generic_name), strength: String(row.strength), dosageFormId: String(row.dosage_form_id),
      ...(row.brand && { brand: String(row.brand) }), ...(row.category && { category: String(row.category) }),
      ...(row.indication && { indication: String(row.indication) }), ...(row.classification && { classification: String(row.classification) as 'OTC' | 'RX' }),
      ...(row.template && { template: String(row.template) as Medicine['template'] }), ...(image && { image }),
      ...(row.crop_json && { crop: JSON.parse(String(row.crop_json)) as Medicine['crop'] }), ...(row.palette && { palette: String(row.palette) as Medicine['palette'] }) };
  }));
  const links = rows('teaching_topic_medicines');
  const themes = rows('teaching_topics').map((row) => ({ id: String(row.topic_id), title: String(row.title), code: String(row.draft_code),
    ids: links.filter((link) => link.topic_id === row.topic_id).sort((a, b) => Number(a.position) - Number(b.position)).map((link) => String(link.medicine_id)) }));
  return { catalog, themes };
}

export async function saveCloudTeachingDraft(draft: CloudTeachingDraft) {
  const session = googleSession();
  if (!session) throw new Error('請先登入 Google 教師帳號。');
  const generation = crypto.randomUUID(); const at = new Date().toISOString();
  const client = new SheetsClient(session.config.privateSpreadsheetId, { accessToken: session.accessToken });
  const meta = recordsByRange(await client.batchGet(['meta!A:D'])).get('meta') ?? [];
  const currentGeneration = String([...meta].reverse().find((row) => row.key === 'teaching_generation')?.value ?? '');
  if (currentGeneration !== loadedGeneration) throw new Error('藥品教案草稿已由其他人更新。請重新載入並比較後再儲存。');
  const medicineRows = [];
  for (const item of draft.catalog) {
    let fileId = item.image ? imageState.get(item.id)?.dataUrl === item.image ? imageState.get(item.id)?.fileId : undefined : undefined;
    if (item.image && !fileId) {
      if (!validDataImage(item.image)) throw new Error('草稿圖片必須是管理頁處理過的 PNG、JPEG 或 WebP。');
      const blob = await (await fetch(item.image)).blob();
      const uploaded = await uploadDraftMedicineImage(blob, `draft-${item.id}.${blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1]}`);
      fileId = uploaded.id; imageState.set(item.id, { fileId, dataUrl: item.image });
    }
    medicineRows.push([generation, item.id, item.genericName, item.strength, item.dosageFormId, item.brand ?? '', item.category ?? '', item.indication ?? '',
      item.classification ?? '', item.template ?? '', fileId ?? '', item.crop ? JSON.stringify(item.crop) : '', item.palette ?? '', at]);
  }
  if (medicineRows.length) await client.append('teaching_medicines!A:N', medicineRows);
  if (draft.themes.length) {
    await client.append('teaching_topics!A:F', draft.themes.map((theme) => [generation, theme.id, theme.title, theme.code, 'draft', at]));
    const links = draft.themes.flatMap((theme) => theme.ids.map((medicineId, position) => [generation, theme.id, medicineId, position]));
    if (links.length) await client.append('teaching_topic_medicines!A:D', links);
  }
  await client.append('meta!A:D', [['teaching_generation', generation, at, session.email]]);
  loadedGeneration = generation;
}
