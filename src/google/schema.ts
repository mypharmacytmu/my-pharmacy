export type SheetColumn = { readonly name: string; readonly description: string };
export type SheetDefinition = {
  readonly title: string;
  readonly visibility: 'private' | 'public';
  readonly key: readonly string[];
  readonly columns: readonly SheetColumn[];
};

const columns = (...names: string[]): readonly SheetColumn[] => names.map((name) => ({ name, description: name }));

export const privateSheetSchema: readonly SheetDefinition[] = [
  { title: 'meta', visibility: 'private', key: ['key'], columns: columns('key', 'value', 'updated_at', 'updated_by') },
  { title: 'medicine_catalog', visibility: 'private', key: ['generation_id', 'medicine_id'], columns: columns('generation_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'status', 'row_version', 'updated_at') },
  { title: 'medicine_brands', visibility: 'private', key: ['generation_id', 'medicine_id', 'brand_id'], columns: columns('generation_id', 'medicine_id', 'brand_id', 'brand_name', 'status', 'updated_at') },
  { title: 'taxonomy_versions', visibility: 'private', key: ['generation_id', 'taxonomy_version'], columns: columns('generation_id', 'taxonomy_version', 'base_version', 'status', 'approved_at', 'created_at') },
  { title: 'taxonomy_terms', visibility: 'private', key: ['generation_id', 'taxonomy_version', 'kind', 'term_id'], columns: columns('generation_id', 'taxonomy_version', 'kind', 'term_id', 'label', 'status') },
  { title: 'cases', visibility: 'private', key: ['generation_id', 'case_id'], columns: columns('generation_id', 'case_id', 'current_revision_id', 'status', 'created_at', 'updated_at', 'row_version') },
  // review_status is a deprecated positional column retained so existing Sheets
  // remain schema-compatible. Readers ignore it and writers leave it blank.
  { title: 'case_revisions', visibility: 'private', key: ['generation_id', 'case_id', 'revision_id'], columns: columns('generation_id', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'taxonomy_version', 'review_status', 'lifecycle_status', 'stage', 'answer_json', 'created_at', 'updated_at') },
  { title: 'case_dialogues', visibility: 'private', key: ['generation_id', 'case_id', 'revision_id'], columns: columns('generation_id', 'case_id', 'revision_id', 'patient_name', 'speech') },
  { title: 'pharmacies', visibility: 'private', key: ['generation_id', 'pharmacy_id', 'version_id'], columns: columns('generation_id', 'pharmacy_id', 'version_id', 'name', 'layout_version', 'status', 'created_at', 'row_version') },
  { title: 'pharmacy_slots', visibility: 'private', key: ['generation_id', 'assessment_id', 'version_id', 'rack_id', 'slot_index'], columns: columns('generation_id', 'assessment_id', 'version_id', 'rack_id', 'slot_index', 'medicine_id', 'selectable') },
  { title: 'medicine_images', visibility: 'private', key: ['image_id'], columns: columns('image_id', 'medicine_id', 'drive_file_id', 'mime_type', 'byte_size', 'width', 'height', 'draft_url', 'published_url', 'permission_checked_at', 'status') },
  { title: 'teaching_medicines', visibility: 'private', key: ['generation_id', 'medicine_id'], columns: columns('generation_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'brand', 'category', 'indication', 'classification', 'template', 'drive_file_id', 'crop_json', 'palette', 'updated_at') },
  { title: 'teaching_topics', visibility: 'private', key: ['generation_id', 'topic_id'], columns: columns('generation_id', 'topic_id', 'title', 'draft_code', 'status', 'updated_at') },
  { title: 'teaching_topic_medicines', visibility: 'private', key: ['generation_id', 'topic_id', 'medicine_id'], columns: columns('generation_id', 'topic_id', 'medicine_id', 'position') },
  { title: 'assessments', visibility: 'private', key: ['generation_id', 'assessment_id'], columns: columns('generation_id', 'assessment_id', 'name', 'draft_code', 'current_version_id', 'status', 'updated_at') },
  { title: 'assessment_versions', visibility: 'private', key: ['generation_id', 'assessment_id', 'version_id'], columns: columns('generation_id', 'assessment_id', 'version_id', 'schedule_kind', 'schedule_json', 'taxonomy_version', 'verified_signature', 'exported_signature', 'created_at', 'status') },
  { title: 'assessment_cases', visibility: 'private', key: ['generation_id', 'assessment_id', 'version_id', 'position'], columns: columns('generation_id', 'assessment_id', 'version_id', 'position', 'case_id', 'revision_id') },
  { title: 'import_audit', visibility: 'private', key: ['import_id'], columns: columns('import_id', 'source_type', 'source_name', 'preview_hash', 'result', 'counts_json', 'errors_json', 'actor', 'created_at') },
  { title: 'publication_audit', visibility: 'private', key: ['publication_id'], columns: columns('publication_id', 'content_type', 'content_id', 'version_id', 'code', 'result', 'sha256', 'actor', 'created_at', 'details_json') },
  { title: 'backup_index', visibility: 'private', key: ['backup_id'], columns: columns('backup_id', 'drive_file_id', 'format', 'sha256', 'created_at', 'created_by', 'status') },
] as const;

export const publicSheetSchema: readonly SheetDefinition[] = [
  { title: 'publication_index', visibility: 'public', key: ['content_type', 'code'], columns: columns('content_type', 'code', 'active', 'version_id', 'published_at', 'sha256') },
  { title: 'slot_design_versions', visibility: 'public', key: ['version_id'], columns: columns('version_id', 'code', 'published_at', 'sha256', 'medicines_json', 'racks_json') },
  { title: 'taxonomy_versions', visibility: 'public', key: ['version_id'], columns: columns('version_id', 'base_version', 'published_at', 'sha256', 'indication_count', 'drug_class_count') },
  { title: 'taxonomy_terms', visibility: 'public', key: ['version_id', 'kind', 'term_id'], columns: columns('version_id', 'kind', 'term_id', 'label', 'status') },
  { title: 'assessment_versions', visibility: 'public', key: ['version_id'], columns: columns('version_id', 'name', 'rules_version', 'schedule_kind', 'schedule_json', 'taxonomy_version', 'pharmacy_version_id', 'published_at', 'sha256') },
  { title: 'assessment_cases', visibility: 'public', key: ['version_id', 'position'], columns: columns('version_id', 'position', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'answer_json') },
  { title: 'assessment_dialogues', visibility: 'public', key: ['version_id', 'case_id'], columns: columns('version_id', 'case_id', 'patient_name', 'speech') },
  { title: 'assessment_medicines', visibility: 'public', key: ['version_id', 'medicine_id'], columns: columns('version_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'brand_name', 'image_url') },
  { title: 'assessment_slots', visibility: 'public', key: ['version_id', 'rack_id', 'slot_index'], columns: columns('version_id', 'rack_id', 'slot_index', 'medicine_id', 'selectable') },
  { title: 'assessment_taxonomy', visibility: 'public', key: ['version_id', 'kind', 'term_id'], columns: columns('version_id', 'kind', 'term_id', 'label') },
  { title: 'teaching_versions', visibility: 'public', key: ['version_id'], columns: columns('version_id', 'title', 'published_at', 'sha256') },
  { title: 'teaching_medicines', visibility: 'public', key: ['version_id', 'position'], columns: columns('version_id', 'position', 'generic_name', 'strength', 'dosage_form_id', 'brand', 'category', 'indication', 'classification', 'template', 'image_url', 'crop_json', 'palette_json') },
  { title: 'personal_practice_index', visibility: 'public', key: ['version_id'], columns: columns('version_id', 'source_generation', 'source_updated_at', 'taxonomy_version', 'published_at', 'sha256', 'case_count', 'medicine_count') },
  { title: 'personal_practice_cases', visibility: 'public', key: ['version_id', 'case_id'], columns: columns('version_id', 'case_id', 'revision_id', 'case_kind', 'title', 'prompt', 'explanation', 'target_seconds', 'allow_personal_practice', 'answer_json') },
  { title: 'personal_practice_dialogues', visibility: 'public', key: ['version_id', 'case_id'], columns: columns('version_id', 'case_id', 'patient_name', 'speech') },
  { title: 'personal_practice_medicines', visibility: 'public', key: ['version_id', 'medicine_id'], columns: columns('version_id', 'medicine_id', 'generic_name', 'strength', 'dosage_form_id', 'drug_class_id', 'indication_ids_json', 'pregnancy_status', 'image_url') },
  { title: 'personal_practice_taxonomy', visibility: 'public', key: ['version_id', 'kind', 'term_id'], columns: columns('version_id', 'kind', 'term_id', 'label') },
] as const;

export const headersFor = (definition: SheetDefinition) => definition.columns.map(({ name }) => name);

export function validateSchemaDefinitions(definitions: readonly SheetDefinition[]) {
  const titles = new Set<string>();
  for (const definition of definitions) {
    if (titles.has(definition.title)) throw new Error('工作表名稱重複：' + definition.title);
    titles.add(definition.title);
    const headers = headersFor(definition);
    if (new Set(headers).size !== headers.length || definition.key.some((key) => !headers.includes(key)))
      throw new Error('工作表欄位或主鍵定義不正確：' + definition.title);
  }
}
