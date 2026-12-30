import { prepareAssessment } from '../case-bank/publication';
import type { PublicationPayload } from './publication';
import { fileHash } from '../case-bank/publication';

export type ReturnTypeOfPrepareAssessment = ReturnType<typeof prepareAssessment>;

export async function assessmentPublicationPayload(result: ReturnTypeOfPrepareAssessment, imageUrls: ReadonlyMap<string, string> = new Map()): Promise<PublicationPayload> {
  const { publication, dialogue, metadata, proposal, version } = result;
  const answer = (question: typeof publication.edition.cases[number]) => {
    const teaching = question.teaching ? { teaching: question.teaching } : {};
    if (question.kind === 'otc') return {
      ...teaching,
      requiredIndicationIds: question.requiredIndicationIds, allergyDrugClassIds: question.allergyDrugClassIds,
      pregnancy: question.pregnancy, maxDistinctMedicines: question.maxDistinctMedicines,
    };
    return question.answerMedicineIds ? { ...teaching, answerMedicineIds: question.answerMedicineIds } : { ...teaching, answerMedicineId: question.answerMedicineId };
  };
  const immutableRows = {
    assessment_versions: [[version, metadata.name, publication.edition.rulesVersion, publication.schedule.kind,
      JSON.stringify({ ...(publication.schedule.kind === 'pool' ? publication.schedule.counts : {}), ...(publication.entryMode && { entryMode: publication.entryMode }) }), publication.edition.taxonomy.taxonomyVersion,
      version, new Date().toISOString(), '']],
    assessment_cases: publication.edition.cases.map((question, position) => [version, position, question.id,
      result.revisions.find((revision) => revision.caseId === question.id)?.revisionId ?? '', question.kind, question.title, question.prompt,
      question.explanation, question.targetSeconds, question.allowPersonalPractice, JSON.stringify(answer(question))]),
    assessment_dialogues: Object.entries(dialogue.cases).map(([caseId, item]) => [version, caseId, item.name, item.speech]),
    assessment_medicines: publication.edition.pharmacy.medicines.map((medicine) => [version, medicine.id, medicine.genericName, medicine.strength,
      medicine.dosageFormId, medicine.drugClassId ?? '', JSON.stringify(medicine.indicationIds ?? []), medicine.pregnancyStatus ?? '',
      dialogue.teacherBrands?.[medicine.id] ?? '', imageUrls.get(medicine.id) ?? '']),
    assessment_slots: publication.edition.pharmacy.racks.flatMap((rack) => rack.placements.map((slot) => [version, rack.rackId, slot.slotIndex, slot.medicineId, slot.selectable])),
    assessment_taxonomy: [
      ...publication.edition.taxonomy.indications.map((term) => [version, 'indication', term.id, term.label]),
      ...publication.edition.taxonomy.drugClasses.map((term) => [version, 'drug_class', term.id, term.label]),
    ],
  };
  const sha256 = await fileHash(new TextEncoder().encode(JSON.stringify(immutableRows)));
  immutableRows.assessment_versions[0][8] = sha256;
  return { kind: 'assessment', code: proposal.code, versionId: version, sha256, immutableRows };
}
