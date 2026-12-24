export type Role = 'admin' | 'annotator'
export type Layer = 'layer_1' | 'layer_2'

export interface Me {
  id: string
  email: string
  role: Role
  can_layer_1: boolean
  can_layer_2: boolean
}

export interface UserRow extends Me {
  is_active: boolean
  created_at: string
}

export interface Token {
  word_index: number
  printed_word: string
  /** 1-based line on the child's sheet (from passage newlines). */
  line_index?: number
  core?: string | null
  leading_punct?: string | null
  trailing_punct?: string | null
}

export interface Passage {
  id: string
  code: string
  title: string
  title_urdu: string | null
  title_en: string | null
  level: string | null
  grade: number | null
  urdu_text: string
  created_at: string
  tokens: Token[]
  /** Recordings using this passage; deletion is only allowed at 0. */
  recording_count: number
}

export interface PassagePdfPreviewItem {
  code: string
  title: string
  title_urdu: string | null
  title_en: string | null
  level: string | null
  grade: number | null
  urdu_text: string
  word_count: number
  status: 'new' | 'exists'
  existing_title: string | null
}

export interface PassagePdfPreview {
  filename: string
  passages: PassagePdfPreviewItem[]
}

export interface PassageUploadSkip {
  code: string
  reason: string
}

export interface PassageUploadResult {
  filename: string
  parsed_count: number
  created: Passage[]
  skipped: PassageUploadSkip[]
}

export interface ScanFile {
  filename: string
  size_bytes: number
  duration_seconds: number | null
}

export interface RecordingRow {
  id: string
  source_ref: string
  duration_seconds: string | null
  passage_code: string
  passage_attempt: number
  grade: number
  gender: string
  noise_level: string
  ingested_at: string
  withdrawn_at: string | null
  withdrawn_reason: string | null
  task_statuses: Partial<Record<Layer, string>>
}

export interface Stats {
  recordings_total: number
  tasks_available: number
  tasks_in_progress: number
  tasks_submitted: number
  annotators: number
  last_export_at: string | null
}

export interface Task {
  id: string
  layer: Layer
  status: string
  checked_out_at: string | null
  lease_expires_at: string | null
  recording_id: string
  passage_code: string
  duration_seconds: number | null
  audio_url: string
  tokens: Token[] | null
  /** When set, only this annotator may take the task from the pool. */
  assigned_to_id: string | null
  assigned_to_email: string | null
}

export type AssignmentScope = 'all' | 'passages' | 'recordings'

export interface AssignTasksIn {
  annotator_id: string
  layer: Layer | 'both'
  scope: AssignmentScope
  /** Used when scope is "passages". */
  passage_codes?: string[]
  /** Used when scope is "recordings". */
  recording_ids?: string[]
}

export interface AssignTasksResult {
  assigned: number
  skipped: number
}


export interface MyWorkItem {
  id: string
  layer: Layer
  status: string
  recording_id: string
  source_ref: string
  passage_code: string
  duration_seconds?: number | null
  submitted_at?: string | null
  summary?: string | null
  /** Latest update request on submitted work. */
  update_request_status?: UpdateRequestStatus | null
  update_request_review_note?: string | null
}

export interface MyWorkCounts {
  remaining: number
  in_progress: number
  submitted: number
  total: number
}

export interface MyWorkOut {
  counts: MyWorkCounts
  remaining: MyWorkItem[]
  submitted: MyWorkItem[]
}


export interface AssignableRecording {
  id: string
  source_ref: string
  passage_code: string
  grade: number
  withdrawn_at: string | null
  layer_1_status: string | null
  layer_2_status: string | null
  layer_1_assigned_to: string[]
  layer_2_assigned_to: string[]
  audio_url: string
}

export interface DraftOut {
  payload: unknown
  updated_at: string
}

export interface DraftSaved {
  updated_at: string
  lease_expires_at: string | null
}

export interface SubmissionRow {
  id: string
  layer: Layer
  passage_code: string
  recording_id: string
  source_ref: string
  submitted_by_email: string
  submitted_at: string
  summary: string
  grade?: number | null
  word_error_rate?: number | null
  sub_count?: number | null
  omi_count?: number | null
  ins_count?: number | null
  other_error_count?: number | null
  passage_word_count?: number | null
  wcpm?: number | null
  percent_correct?: number | null
  self_correction_count?: number | null
}

export interface Layer2Metrics {
  passage_word_count: number
  error_word_count: number
  word_error_rate: number
  sub_count: number
  omi_count: number
  ins_count: number
  other_error_count: number
  tag_counts: Record<string, number>
  wcpm?: number
  percent_correct?: number
  self_correction_count?: number
  words_scored?: number
  correct_count?: number
  minutes?: number
}

export interface SubmissionDetail extends SubmissionRow {
  duration_seconds: number | null
  audio_url: string
  tokens: Token[] | null
  payload: unknown
  layer2_metrics?: Layer2Metrics | null
  layer1_metrics?: Layer2Metrics | null
  passage_title?: string | null
  passage_urdu?: string | null
}

export interface SubmissionWrongWord {
  word: string
  count: number
  top_tag: string | null
  task_ids: string[]
}

export interface SubmissionStats {
  layer_1_count: number
  layer_2_count: number
  both_layers_count: number
  mean_word_error_rate: number | null
  total_insertions: number
  tag_counts: { code: string; count: number }[]
  sub_count: number
  omi_count: number
  ins_count: number
  other_error_count: number
  top_wrong_words: SubmissionWrongWord[]
  grades: number[]
  annotators: string[]
  passage_codes: string[]
}

export type KoboMode = 'live' | 'mock'

export interface KoboConfig {
  mode: KoboMode
  base_url: string
  asset_uid: string
  connected: boolean
  last_synced_at: string | null
  pending_count: number
  imported_count: number
  /** Masked token preview for the UI (never the full secret). */
  token_preview: string | null
}

export interface KoboSubmissionRow {
  id: string
  submitted_at: string
  passage_code: string
  passage_title: string
  passage_level?: string | null
  passage_grade?: number | null
  passage_title_code?: string | null
  passage_matched?: boolean
  urdu_text: string
  audio_filename: string
  /** Proxied Kobo media URL (live sync). */
  audio_remote_url?: string | null
  /** Local data URL after download / import. */
  audio_url?: string | null
  duration_seconds: number | null
  grade: number
  gender: string
  first_language: string
  school_type: string
  noise_level: 'quiet' | 'moderate' | 'noisy'
  interruption: boolean
  assessor_notes: string | null
  passage_attempt: number
  imported: boolean
  source?: 'live' | 'mock'
}

export interface KoboImportResult {
  imported: number
  skipped: number
  passages_created: number
  recordings_created: number
  tasks_created: number
  skip_reasons?: string[]
}

export interface Marks {
  first: number | null
  last: number | null
  boundary: number | null
}

export const MARK_KEYS = ['first', 'last', 'boundary'] as const
export type MarkKey = (typeof MARK_KEYS)[number]

export function marksComplete(m: Marks): boolean {
  return m.first !== null && m.last !== null && m.boundary !== null
}

export function marksPayload(m: Marks) {
  return {
    first_word_mark_seconds: m.first,
    last_word_mark_seconds: m.last,
    boundary_60s_mark_seconds: m.boundary,
  }
}

export interface ErrorTag {
  code: string
  label: string
  /** true = real mistake, false = note, null = special (AUD/UNSURE). */
  countsAsError: boolean | null
}

/** Built-in Layer 2 tags (Nov 2026 change spec). Admins can add/remove in Layer 2 options. */
export const DEFAULT_ERROR_TAGS: ErrorTag[] = [
  { code: 'SUB', label: 'Said a different word / کوئی اور لفظ پڑھا', countsAsError: true },
  { code: 'MIS', label: 'Said it wrong / لفظ غلط پڑھا', countsAsError: true },
  { code: 'OMI', label: 'Skipped word / لفظ چھوڑ دیا', countsAsError: true },
  { code: 'TOLD', label: 'Got stuck / was told the word / اٹک گیا', countsAsError: true },
  { code: 'PAR', label: "Didn't finish the word / لفظ ادھورا چھوڑا", countsAsError: true },
  { code: 'WB', label: 'Joined or broke words / الفاظ جوڑے یا توڑے', countsAsError: true },
  { code: 'TRN', label: 'Words in wrong order / ترتیب بدل دی', countsAsError: true },
  { code: 'UNI', label: "Can't understand the child / سمجھ نہیں آیا", countsAsError: true },
  { code: 'SC', label: 'Fixed it themselves / خود درست کیا', countsAsError: false },
  { code: 'REP', label: 'Repeated / دہرایا', countsAsError: false },
  { code: 'HES', label: 'Paused briefly / تھوڑا رکا', countsAsError: false },
  { code: 'SND', label: 'Spelled it out first / ہجے کر کے پڑھا', countsAsError: false },
  { code: 'ACC', label: 'Accent, but right word / لہجے کا فرق', countsAsError: false },
  { code: 'AUD', label: 'Audio problem / آواز کا مسئلہ', countsAsError: null },
  { code: 'UNSURE', label: 'Not sure / یقین نہیں', countsAsError: null },
]

/** @deprecated Prefer DEFAULT_ERROR_TAGS or api.errorTags(). Kept for older imports. */
export const ERROR_TAGS = DEFAULT_ERROR_TAGS

// --- update requests: edit submitted work, admin approves ---------------------

export type UpdateRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn'

/** Same shape as the layer's submit body. */
export interface Layer1Payload {
  transcript_urdu: string
  first_word_mark_seconds: number
  last_word_mark_seconds: number
  boundary_60s_mark_seconds: number
}

export interface Layer2Payload {
  first_word_mark_seconds: number
  last_word_mark_seconds: number
  boundary_60s_mark_seconds: number
  recited: boolean
  speech_difficulty: boolean
  words: { word_index: number; is_error: boolean; error_tag: string | null }[]
  insertions: { after_word_index: number; inserted_text: string; position_within_slot: number }[]
}

export type AnnotationPayload = Layer1Payload | Layer2Payload

export interface UpdateRequest {
  id: string
  task_id: string
  layer: Layer
  status: UpdateRequestStatus
  note: string | null
  payload: AnnotationPayload
  created_at: string
  updated_at: string
  reviewed_at: string | null
  review_note: string | null
}

export interface EditableTask {
  task: Task
  current: AnnotationPayload
  pending: UpdateRequest | null
  last_reviewed: UpdateRequest | null
}

export interface UpdateRequestRow {
  id: string
  task_id: string
  layer: Layer
  status: UpdateRequestStatus
  passage_code: string
  recording_id: string
  source_ref: string
  requested_by_email: string
  note: string | null
  created_at: string
  updated_at: string
  reviewed_by_email: string | null
  reviewed_at: string | null
  review_note: string | null
}

export interface UpdateRequestDetail extends UpdateRequestRow {
  task: Task
  passage_urdu: string | null
  current: AnnotationPayload
  proposed: AnnotationPayload
}
