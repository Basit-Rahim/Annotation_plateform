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
}

export interface Passage {
  id: string
  code: string
  title: string
  urdu_text: string
  created_at: string
  tokens: Token[]
  /** Recordings using this passage; deletion is only allowed at 0. */
  recording_count: number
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

export interface AssignableRecording {
  id: string
  source_ref: string
  passage_code: string
  grade: number
  withdrawn_at: string | null
  layer_1_status: string | null
  layer_2_status: string | null
  layer_1_assigned_to: string | null
  layer_2_assigned_to: string | null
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
}

export interface SubmissionDetail extends SubmissionRow {
  duration_seconds: number | null
  audio_url: string
  tokens: Token[] | null
  payload: unknown
}

export interface RecordingUploadMeta {
  filename: string
  size_bytes: number
  duration_seconds: number | null
  /** Object/data URL used by the waveform player in demo mode. */
  audio_url: string
  passage_attempt: number
  grade: number
  gender: string
  first_language: string
  school_type: string
  noise_level: 'quiet' | 'moderate' | 'noisy'
  interruption: boolean
  assessor_notes: string | null
}

export interface UploadPassageResult {
  passage: Passage
  recordings_created: number
  tasks_created: number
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
  /** true = Error chip, false = Correct chip, null = leave chip as-is (e.g. INS). */
  countsAsError: boolean | null
}

/** Annex E.1 default list. Admins can add/remove options in Layer 2 options. */
export const DEFAULT_ERROR_TAGS: ErrorTag[] = [
  { code: 'SUB', label: 'Substitution', countsAsError: true },
  { code: 'MIS', label: 'Mispronunciation', countsAsError: true },
  { code: 'OMI', label: 'Omission', countsAsError: true },
  { code: 'INS', label: 'Insertion', countsAsError: null },
  { code: 'PRO', label: 'Prompted', countsAsError: true },
  { code: 'SC', label: 'Self-correction', countsAsError: false },
  { code: 'REP', label: 'Repetition', countsAsError: false },
  { code: 'HES', label: 'Hesitation', countsAsError: false },
  { code: 'PAR', label: 'Partial word', countsAsError: true },
  { code: 'CS', label: 'Code-switch', countsAsError: true },
  { code: 'TRN', label: 'Transposition', countsAsError: false },
  { code: 'UNI', label: 'Unintelligible', countsAsError: true },
]

/** @deprecated Prefer DEFAULT_ERROR_TAGS or api.errorTags(). Kept for older imports. */
export const ERROR_TAGS = DEFAULT_ERROR_TAGS
