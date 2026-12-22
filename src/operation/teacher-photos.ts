import type { MedicineInput } from '../model';
import { safeImage, validateIndex, validatePack } from '../teaching';
import { publicSheetsRepository } from '../google/published';

export type PhotoCandidate = Pick<MedicineInput, 'genericName' | 'strength' | 'dosageFormId' | 'brand' | 'image'>;
const normalize = (value: string) => value.trim().replace(/\s+/gu, ' ').toLowerCase();
function photoKey(item: PhotoCandidate) {
  if (!item.brand?.trim() || !item.genericName.trim() || !item.strength.trim() || !item.dosageFormId.trim()) return undefined;
  return JSON.stringify([normalize(item.brand), normalize(item.genericName), normalize(item.strength), normalize(item.dosageFormId)]);
}

// Only the site's own teaching images or publicly served Google image URLs are candidates.
export function teacherPhotoUrl(path: string | undefined, base = import.meta.env.BASE_URL) {
  const local = path?.startsWith('teaching/') ? path.slice('teaching/'.length) : path;
  if (safeImage(local)) return base + 'teaching/' + local;
  if (!path) return undefined;
  try {
    const url = new URL(path);
    if (url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com') &&
        !url.username && !url.password) return url.href;
  } catch { /* an unrecognized path must not be used as a fallback */ }
}

export function matchTeacherPhotos<T extends PhotoCandidate>(medicines: readonly T[], candidates: readonly PhotoCandidate[], base = import.meta.env.BASE_URL): T[] {
  const photos = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const key = photoKey(candidate);
    const url = teacherPhotoUrl(candidate.image, base);
    if (!key || !url) continue;
    const matches = photos.get(key) ?? new Set<string>();
    matches.add(url);
    photos.set(key, matches);
  }
  return medicines.map(medicine => {
    // The immutable assessment image is authoritative; never substitute another product.
    if (medicine.image) return { ...medicine, image: teacherPhotoUrl(medicine.image, base) ?? medicine.image };
    const key = photoKey(medicine);
    const matches = key && photos.get(key);
    return matches && matches.size === 1 ? { ...medicine, image: [...matches][0] } : medicine;
  });
}

export async function loadTeacherPhotoCandidates(signal: AbortSignal): Promise<PhotoCandidate[]> {
  const read = async (path: string) => {
    const response = await fetch(import.meta.env.BASE_URL + 'teaching/' + path, { signal, cache: 'force-cache' });
    if (!response.ok) throw new Error('教材圖片索引讀取失敗');
    return response.json();
  };
  const staticPhotos = async () => {
    const index = validateIndex(await read('index.json'));
    const paths = [...new Set(Object.values(index.codes).filter(entry => entry.active).map(entry => entry.manifest))];
    const packs = await Promise.all(paths.map(async path => validatePack(await read(path), path)));
    return packs.flatMap(pack => pack.medicines.filter(medicine => medicine.image));
  };
  const [cloud, local] = await Promise.allSettled([
    publicSheetsRepository(signal).then(repository => repository?.teachingPhotoCandidates(signal) ?? []),
    staticPhotos(),
  ]);
  signal.throwIfAborted();
  const published = cloud.status === 'fulfilled' ? cloud.value : [];
  const bundled = local.status === 'fulfilled' ? local.value : [];
  // Active cloud teaching rows are preferred; a conflict within that source remains ambiguous.
  const cloudKeys = new Set(published.filter(item => teacherPhotoUrl(item.image)).map(photoKey));
  return [...published, ...bundled.filter(item => !cloudKeys.has(photoKey(item)))];
}
