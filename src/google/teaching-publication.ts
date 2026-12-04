import type { Medicine } from '../model';
import { manifestPath, normalizeCode, uniqueForPublication, validatePack, type TeachingPack } from '../teaching';
import { publishDriveImage, revokePublishedImage, uploadDraftMedicineImage } from './drive';
import { GooglePublicationStore, rollbackNewImagePermissions, type NewImageGrant } from './google-publication-store';
import { draftImageFileId } from './private-teaching';
import { publishAtomically } from './publication';
import { googleSession } from './session';
import { fileHash } from '../case-bank/publication';

export async function publishTeachingTheme(theme: { title: string; code: string; ids: string[] }, catalog: Medicine[]) {
  const session = googleSession();
  if (!session) throw new Error('發布教材前必須登入教師 Google 帳號。');
  const code = normalizeCode(theme.code); const version = crypto.randomUUID();
  const selected = uniqueForPublication(theme.ids.map((id) => {
    const item = catalog.find((medicine) => medicine.id === id);
    if (!item) throw new Error('主題包含已移除的藥品：' + id);
    return item;
  }));
  const store = new GooglePublicationStore();
  const grantedPermissions: NewImageGrant[] = [];
  try {
    const medicineRows = [];
    const packMedicines: TeachingPack['medicines'] = [];
    for (const [position, item] of selected.entries()) {
      const { id, image, ...fields } = item;
      let imageUrl = '';
      if (image) {
        let fileId = draftImageFileId(id);
        if (!fileId) {
          const blob = await (await fetch(image)).blob();
          fileId = (await uploadDraftMedicineImage(blob, `draft-${id}.${blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1]}`)).id;
        }
        const published = await publishDriveImage(fileId);
        imageUrl = published.publishedUrl;
        grantedPermissions.push({ fileId, ...published });
      }
      const published = { ...fields, ...(imageUrl && { image: imageUrl }) };
      packMedicines.push(published);
      medicineRows.push([version, position, fields.genericName, fields.strength, fields.dosageFormId, fields.brand ?? '', fields.category ?? '', fields.indication ?? '',
        fields.classification ?? '', fields.template ?? '', imageUrl, fields.crop ? JSON.stringify(fields.crop) : '', fields.palette ? JSON.stringify(fields.palette) : '']);
    }
    const pack: TeachingPack = { schemaVersion: 1, title: theme.title.trim(), version, medicines: packMedicines };
    validatePack(pack, manifestPath(version));
    const immutableRows = { teaching_versions: [[version, pack.title, new Date().toISOString(), '']], teaching_medicines: medicineRows };
    const sha256 = await fileHash(new TextEncoder().encode(JSON.stringify(immutableRows)));
    immutableRows.teaching_versions[0][3] = sha256;
    return await publishAtomically(store, { kind: 'teaching', code, versionId: version, sha256, immutableRows }, session.email);
  } catch (error) {
    await rollbackNewImagePermissions(grantedPermissions, (url) => store.isPublishedImageReferenced(url),
      (fileId, permissionId) => revokePublishedImage(fileId, permissionId));
    throw error;
  }
}
