import type {
  DraftOut,
  DraftSaved,
  ErrorTag,
  KoboConfig,
  KoboImportResult,
  KoboMode,
  KoboSubmissionRow,
  Layer,
  Me,
  Passage,
  PassagePdfPreview,
  PassageUploadResult,
  RecordingRow,
  ScanFile,
  Stats,
  AssignableRecording,
  AssignTasksIn,
  AssignTasksResult,
  SubmissionDetail,
  SubmissionRow,
  SubmissionStats,
  Task,
  Token,
  UserRow,
} from './types'
import { DEFAULT_ERROR_TAGS } from './types'
import { ApiError } from './client'
import {
  downloadKoboAudio,
  fetchKoboSubmissions,
  loadKoboCredentials,
  saveKoboCredentials,
  testKoboConnection,
  type KoboCredentials,
} from './koboLive'

type TaskStatus = 'available' | 'in_progress' | 'submitted' | 'withdrawn'

interface MockTask extends Task {
  status: TaskStatus
  payload: unknown | null
  submitted_by_id: string | null
  submitted_by_email: string | null
  submitted_at: string | null
  assigned_to_id: string | null
  assigned_to_email: string | null
}

interface MockRecording {
  id: string
  source_ref: string
  duration_seconds: string | null
  passage_id: string
  passage_code: string
  passage_attempt: number
  grade: number
  gender: string
  noise_level: string
  ingested_at: string
  withdrawn_at: string | null
  withdrawn_reason: string | null
}

interface MockKoboSubmission extends KoboSubmissionRow {
  imported: boolean
  audio_remote_url?: string | null
  audio_url?: string | null
  source?: 'live' | 'mock'
}

interface MockKoboDb {
  mode: KoboMode
  base_url: string
  asset_uid: string
  connected: boolean
  last_synced_at: string | null
  submissions: MockKoboSubmission[]
}

interface MockState {
  users: UserRow[]
  passwords: Record<string, string>
  passages: Passage[]
  recordings: MockRecording[]
  tasks: MockTask[]
  drafts: Record<string, DraftOut>
  errorTags: ErrorTag[]
  sessionUserId: string | null
  currentTaskByUser: Record<string, string | null>
  incomingFiles: ScanFile[]
  lastExportAt: string | null
  kobo: MockKoboDb
}

const KEY = 'annot:demo:state:v8'
const LEASE_MS = 120 * 60 * 1000
const DEMO_AUDIO_URL = 'https://upload.wikimedia.org/wikipedia/commons/4/45/En-us-hello.ogg'

function seedKoboDb(): MockKoboDb {
  return {
    mode: 'live',
    base_url: 'https://kf.kobotoolbox.org',
    asset_uid: '',
    connected: false,
    last_synced_at: null,
    submissions: [
      {
        id: 'kobo_sub_1001',
        submitted_at: '2026-03-20T09:14:00.000Z',
        passage_code: 'K01',
        passage_title: 'Kobo Passage — School Day',
        passage_level: null,
        urdu_text: 'صبح سکول جانا خوشی کی بات ہے',
        audio_filename: 'kobo-1001-school-day.wav',
        duration_seconds: 14.6,
        grade: 2,
        gender: 'female',
        first_language: 'Urdu',
        school_type: 'public',
        noise_level: 'quiet',
        interruption: false,
        assessor_notes: 'Clear reading, slight hesitation on last word.',
        passage_attempt: 1,
        imported: false,
        source: 'mock',
        audio_remote_url: null,
        audio_url: null,
      },
      {
        id: 'kobo_sub_1002',
        submitted_at: '2026-03-20T10:02:00.000Z',
        passage_code: 'K01',
        passage_title: 'Kobo Passage — School Day',
        passage_level: null,
        urdu_text: 'صبح سکول جانا خوشی کی بات ہے',
        audio_filename: 'kobo-1002-school-day.mp3',
        duration_seconds: 16.1,
        grade: 3,
        gender: 'male',
        first_language: 'Punjabi',
        school_type: 'private',
        noise_level: 'moderate',
        interruption: true,
        assessor_notes: 'Classroom noise in background.',
        passage_attempt: 1,
        imported: false,
        source: 'mock',
        audio_remote_url: null,
        audio_url: null,
      },
      {
        id: 'kobo_sub_1003',
        submitted_at: '2026-03-21T08:40:00.000Z',
        passage_code: 'K02',
        passage_title: 'Kobo Passage — Market',
        passage_level: null,
        urdu_text: 'بازار میں پھل اور سبزیاں ملتی ہیں',
        audio_filename: 'kobo-1003-market.wav',
        duration_seconds: 18.4,
        grade: 2,
        gender: 'female',
        first_language: 'Urdu',
        school_type: 'trust / NGO',
        noise_level: 'noisy',
        interruption: false,
        assessor_notes: null,
        passage_attempt: 2,
        imported: false,
        source: 'mock',
        audio_remote_url: null,
        audio_url: null,
      },
      {
        id: 'kobo_sub_1004',
        submitted_at: '2026-03-21T11:18:00.000Z',
        passage_code: 'P01',
        passage_title: 'Demo Passage 1',
        passage_level: null,
        urdu_text: 'یہ ایک ڈیمو عبارت ہے',
        audio_filename: 'kobo-1004-demo-p01.wav',
        duration_seconds: 12.0,
        grade: 2,
        gender: 'male',
        first_language: 'Urdu',
        school_type: 'public',
        noise_level: 'quiet',
        interruption: false,
        assessor_notes: 'Maps onto existing seeded passage P01.',
        passage_attempt: 1,
        imported: false,
        source: 'mock',
        audio_remote_url: null,
        audio_url: null,
      },
    ],
  }
}

function maskToken(token: string): string | null {
  const t = token.trim()
  if (!t) return null
  if (t.length <= 8) return '••••••••'
  return `${t.slice(0, 4)}…${t.slice(-4)}`
}

const nowIso = () => new Date().toISOString()
const uid = () => Math.random().toString(36).slice(2, 10)

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeTokens(text: string): Token[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((printed_word, i) => ({ word_index: i + 1, printed_word }))
}

function initialState(): MockState {
  const admin: UserRow = {
    id: `u_${uid()}`,
    email: 'admin@example.org',
    role: 'admin',
    can_layer_1: true,
    can_layer_2: true,
    is_active: true,
    created_at: nowIso(),
  }
  const annotator: UserRow = {
    id: `u_${uid()}`,
    email: 'annotator@example.org',
    role: 'annotator',
    can_layer_1: true,
    can_layer_2: true,
    is_active: true,
    created_at: nowIso(),
  }
  const passages: Passage[] = [
    {
      id: `p_${uid()}`,
      code: 'P01',
      title: 'Demo Passage 1',
      title_urdu: 'Demo Passage 1',
      title_en: null,
      level: null,
      grade: null,
      urdu_text: 'یہ ایک ڈیمو عبارت ہے',
      created_at: nowIso(),
      tokens: makeTokens('یہ ایک ڈیمو عبارت ہے'),
      recording_count: 0,
    },
    {
      id: `p_${uid()}`,
      code: 'P02',
      title: 'Demo Passage 2',
      title_urdu: 'Demo Passage 2',
      title_en: null,
      level: null,
      grade: null,
      urdu_text: 'بچہ اردو بلند آواز سے پڑھتا ہے',
      created_at: nowIso(),
      tokens: makeTokens('بچہ اردو بلند آواز سے پڑھتا ہے'),
      recording_count: 0,
    },
  ]
  const recordingA: MockRecording = {
    id: `r_${uid()}`,
    source_ref: 'demo-seeded-001.wav',
    duration_seconds: '11.2',
    passage_id: passages[0].id,
    passage_code: passages[0].code,
    passage_attempt: 1,
    grade: 2,
    gender: 'female',
    noise_level: 'quiet',
    ingested_at: nowIso(),
    withdrawn_at: null,
    withdrawn_reason: null,
  }
  const recordingB: MockRecording = {
    id: `r_${uid()}`,
    source_ref: 'demo-seeded-002.mp3',
    duration_seconds: '17.9',
    passage_id: passages[1].id,
    passage_code: passages[1].code,
    passage_attempt: 1,
    grade: 3,
    gender: 'male',
    noise_level: 'moderate',
    ingested_at: nowIso(),
    withdrawn_at: null,
    withdrawn_reason: null,
  }
  const submittedAt = nowIso()
  const blankAssignee = { assigned_to_id: null as string | null, assigned_to_email: null as string | null }
  const seededTasks: MockTask[] = [
    {
      id: `t_${uid()}`,
      layer: 'layer_1',
      status: 'available',
      checked_out_at: null,
      lease_expires_at: null,
      recording_id: recordingA.id,
      passage_code: recordingA.passage_code,
      duration_seconds: 11.2,
      audio_url: DEMO_AUDIO_URL,
      tokens: null,
      payload: null,
      submitted_by_id: null,
      submitted_by_email: null,
      submitted_at: null,
      ...blankAssignee,
    },
    {
      id: `t_${uid()}`,
      layer: 'layer_2',
      status: 'available',
      checked_out_at: null,
      lease_expires_at: null,
      recording_id: recordingA.id,
      passage_code: recordingA.passage_code,
      duration_seconds: 11.2,
      audio_url: DEMO_AUDIO_URL,
      tokens: clone(passages[0].tokens),
      payload: null,
      submitted_by_id: null,
      submitted_by_email: null,
      submitted_at: null,
      ...blankAssignee,
    },
    {
      id: `t_${uid()}`,
      layer: 'layer_1',
      status: 'submitted',
      checked_out_at: submittedAt,
      lease_expires_at: null,
      recording_id: recordingB.id,
      passage_code: recordingB.passage_code,
      duration_seconds: 17.9,
      audio_url: DEMO_AUDIO_URL,
      tokens: null,
      payload: {
        transcript_urdu: 'یہ ڈیمو جمع شدہ ٹرانسکرپٹ ہے',
        first_word_mark_seconds: 0.4,
        last_word_mark_seconds: 14.2,
        boundary_60s_mark_seconds: 60,
      },
      submitted_by_id: annotator.id,
      submitted_by_email: annotator.email,
      submitted_at: submittedAt,
      assigned_to_id: annotator.id,
      assigned_to_email: annotator.email,
    },
    {
      id: `t_${uid()}`,
      layer: 'layer_2',
      status: 'submitted',
      checked_out_at: submittedAt,
      lease_expires_at: null,
      recording_id: recordingB.id,
      passage_code: recordingB.passage_code,
      duration_seconds: 17.9,
      audio_url: DEMO_AUDIO_URL,
      tokens: clone(passages[1].tokens),
      payload: {
        first_word_mark_seconds: 0.5,
        last_word_mark_seconds: 15.1,
        boundary_60s_mark_seconds: 60,
        words: passages[1].tokens.map((t, i) => ({
          word_index: t.word_index,
          is_error: i === 2,
          error_tag: i === 2 ? 'SUB' : null,
        })),
        insertions: [],
      },
      submitted_by_id: annotator.id,
      submitted_by_email: annotator.email,
      submitted_at: submittedAt,
      assigned_to_id: annotator.id,
      assigned_to_email: annotator.email,
    },
  ]

  return {
    users: [admin, annotator],
    passwords: {
      [admin.id]: 'admin',
      [annotator.id]: 'annotator',
    },
    passages,
    recordings: [recordingA, recordingB],
    tasks: seededTasks,
    drafts: {},
    errorTags: clone(DEFAULT_ERROR_TAGS),
    sessionUserId: null,
    currentTaskByUser: {},
    incomingFiles: [
      { filename: 'demo-001.wav', size_bytes: 180_224, duration_seconds: 12.4 },
      { filename: 'demo-002.mp3', size_bytes: 245_000, duration_seconds: 19.8 },
    ],
    lastExportAt: null,
    kobo: seedKoboDb(),
  }
}

function readState(): MockState {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return initialState()
    const parsed = JSON.parse(raw) as MockState
    if (!Array.isArray(parsed.errorTags) || parsed.errorTags.length === 0) {
      parsed.errorTags = clone(DEFAULT_ERROR_TAGS)
    }
    for (const task of parsed.tasks ?? []) {
      if (task.assigned_to_id === undefined) task.assigned_to_id = null
      if (task.assigned_to_email === undefined) task.assigned_to_email = null
    }
    if (!parsed.kobo || !Array.isArray(parsed.kobo.submissions)) {
      parsed.kobo = seedKoboDb()
    } else if (!parsed.kobo.mode) {
      parsed.kobo.mode = 'live'
    }
    return parsed
  } catch {
    return initialState()
  }
}

function writeState(state: MockState) {
  localStorage.setItem(KEY, JSON.stringify(state))
}

function withState<T>(fn: (state: MockState) => T): T {
  const state = readState()
  const out = fn(state)
  writeState(state)
  return out
}

function ensureSession(state: MockState): UserRow {
  const user = state.users.find((u) => u.id === state.sessionUserId && u.is_active)
  if (!user) throw new ApiError(401, 'Not authenticated')
  return user
}

const STATUS_RANK: Record<string, number> = {
  in_progress: 0,
  checked_out: 0,
  available: 1,
  submitted: 2,
  withdrawn: 3,
}

function tasksForLayer(state: MockState, recordingId: string, layer: Layer): MockTask[] {
  return state.tasks.filter((t) => t.recording_id === recordingId && t.layer === layer && t.status !== 'withdrawn')
}

function bestStatus(tasks: MockTask[]): string | undefined {
  let best: MockTask | undefined
  for (const task of tasks) {
    if (!best || (STATUS_RANK[task.status] ?? 9) < (STATUS_RANK[best.status] ?? 9)) best = task
  }
  return best?.status
}

function recordingTaskStatuses(state: MockState, recordingId: string): Partial<Record<Layer, string>> {
  return {
    layer_1: bestStatus(tasksForLayer(state, recordingId, 'layer_1')),
    layer_2: bestStatus(tasksForLayer(state, recordingId, 'layer_2')),
  }
}

function assigneeEmails(state: MockState, recordingId: string, layer: Layer): string[] {
  const emails: string[] = []
  for (const task of tasksForLayer(state, recordingId, layer)) {
    if (task.assigned_to_email && !emails.includes(task.assigned_to_email)) emails.push(task.assigned_to_email)
  }
  return emails.sort()
}

function layerStatusLabel(tasks: MockTask[]): string | null {
  if (tasks.length === 0) return null
  if (tasks.length === 1) return tasks[0].status
  const counts = new Map<string, number>()
  for (const task of tasks) counts.set(task.status, (counts.get(task.status) ?? 0) + 1)
  return [...counts.entries()].map(([status, n]) => `${n} ${status.replace('_', ' ')}`).join(', ')
}

function scopeRecordingIds(state: MockState, body: AssignTasksIn): Set<string> {
  if (body.scope === 'all') {
    return new Set(state.recordings.filter((r) => !r.withdrawn_at).map((r) => r.id))
  }
  if (body.scope === 'passages') {
    const codes = new Set((body.passage_codes ?? []).map((c) => c.toUpperCase()))
    if (!codes.size) throw new ApiError(422, 'Select at least one passage')
    return new Set(state.recordings.filter((r) => !r.withdrawn_at && codes.has(r.passage_code)).map((r) => r.id))
  }
  const ids = body.recording_ids ?? []
  if (!ids.length) throw new ApiError(422, 'Select at least one recording')
  return new Set(ids.filter((id) => state.recordings.some((r) => r.id === id && !r.withdrawn_at)))
}

function holdsTask(tasks: MockTask[], annotatorId: string): boolean {
  return tasks.some(
    (t) =>
      t.assigned_to_id === annotatorId &&
      (t.status === 'available' || t.status === 'in_progress' || t.status === 'submitted'),
  )
}

function newAssignmentTask(state: MockState, recordingId: string, layer: Layer, annotator: UserRow): MockTask {
  const rec = state.recordings.find((r) => r.id === recordingId)
  const sibling = state.tasks.find((t) => t.recording_id === recordingId && t.layer === layer)
  const passage = state.passages.find((p) => p.id === rec?.passage_id)
  return {
    id: `t_${uid()}`,
    layer,
    status: 'available',
    checked_out_at: null,
    lease_expires_at: null,
    recording_id: recordingId,
    passage_code: rec?.passage_code ?? sibling?.passage_code ?? '—',
    duration_seconds: sibling?.duration_seconds ?? (rec?.duration_seconds != null ? Number(rec.duration_seconds) : null),
    audio_url: sibling?.audio_url ?? `/api/audio/${recordingId}`,
    tokens: layer === 'layer_2' ? clone(sibling?.tokens ?? passage?.tokens ?? null) : null,
    payload: null,
    submitted_by_id: null,
    submitted_by_email: null,
    submitted_at: null,
    assigned_to_id: annotator.id,
    assigned_to_email: annotator.email,
  }
}

function passageWithUsage(state: MockState): Passage[] {
  const counts: Record<string, number> = {}
  for (const rec of state.recordings) counts[rec.passage_id] = (counts[rec.passage_id] ?? 0) + 1
  return state.passages.map((p) => ({ ...p, recording_count: counts[p.id] ?? 0 }))
}

function currentTaskForUser(state: MockState, userId: string): MockTask | null {
  const id = state.currentTaskByUser[userId]
  if (!id) return null
  const task = state.tasks.find((t) => t.id === id)
  if (!task || task.status !== 'in_progress') {
    state.currentTaskByUser[userId] = null
    return null
  }
  return task
}

function assertAdmin(user: UserRow) {
  if (user.role !== 'admin') throw new ApiError(403, 'Admin access required')
}

function submissionSummary(task: MockTask): string {
  const payload = task.payload as Record<string, unknown> | null
  if (!payload) return 'No payload'
  if (task.layer === 'layer_1') {
    const text = String(payload.transcript_urdu ?? '').trim()
    if (!text) return 'Empty transcript'
    return text.length > 80 ? `${text.slice(0, 80)}…` : text
  }
  const words = Array.isArray(payload.words) ? payload.words : []
  const errors = words.filter((w) => (w as { is_error?: boolean }).is_error).length
  return `${words.length} words · ${errors} marked error`
}

function layer2MetricsFromTask(state: MockState, task: MockTask) {
  const passage = state.passages.find((p) => p.code === task.passage_code)
  const passageWordCount = passage?.tokens.length ?? 0
  const payload = (task.payload ?? {}) as {
    words?: { word_index: number; is_error?: boolean; error_tag?: string | null }[]
    insertions?: unknown[]
  }
  const nonError = new Set(state.errorTags.filter((t) => t.countsAsError === false).map((t) => t.code))
  let sub = 0
  let omi = 0
  let other = 0
  let errorWords = 0
  for (const w of payload.words ?? []) {
    if (!w.is_error) continue
    if (w.error_tag && nonError.has(w.error_tag)) continue
    errorWords += 1
    if (w.error_tag === 'SUB') sub += 1
    else if (w.error_tag === 'OMI') omi += 1
    else other += 1
  }
  const ins = (payload.insertions ?? []).length
  const denom = Math.max(passageWordCount, 1)
  return {
    passage_word_count: passageWordCount,
    error_word_count: errorWords,
    word_error_rate: Math.round(((errorWords + ins) / denom) * 10000) / 10000,
    sub_count: sub,
    omi_count: omi,
    ins_count: ins,
    other_error_count: other,
  }
}

function toSubmissionRow(state: MockState, task: MockTask): SubmissionRow {
  const recording = state.recordings.find((r) => r.id === task.recording_id)
  const base: SubmissionRow = {
    id: task.id,
    layer: task.layer,
    passage_code: task.passage_code,
    recording_id: task.recording_id,
    source_ref: recording?.source_ref ?? task.recording_id,
    submitted_by_email: task.submitted_by_email ?? 'unknown',
    submitted_at: task.submitted_at ?? task.checked_out_at ?? nowIso(),
    summary: submissionSummary(task),
    grade: recording?.grade ?? null,
  }
  if (task.layer === 'layer_2') {
    const m = layer2MetricsFromTask(state, task)
    return { ...base, ...m }
  }
  return base
}

function toSubmissionDetail(state: MockState, task: MockTask): SubmissionDetail {
  const row = toSubmissionRow(state, task)
  const passage = state.passages.find((p) => p.code === task.passage_code)
  const detail: SubmissionDetail = {
    ...row,
    duration_seconds: task.duration_seconds,
    audio_url: task.audio_url,
    tokens: clone(task.tokens),
    payload: clone(task.payload),
    passage_title: passage?.title ?? null,
    passage_urdu: passage?.urdu_text ?? null,
  }
  if (task.layer === 'layer_2') {
    const m = layer2MetricsFromTask(state, task)
    detail.layer2_metrics = { ...m, tag_counts: {} }
  }
  return detail
}

function addRecordingWithTasks(
  state: MockState,
  passage: Passage,
  file: {
    filename: string
    duration_seconds: number | null
    audio_url?: string
    passage_attempt?: number
    grade?: number
    gender?: string
    noise_level?: string
  },
) {
  const recordingId = `r_${uid()}`
  const rec: MockRecording = {
    id: recordingId,
    source_ref: file.filename,
    duration_seconds: file.duration_seconds === null ? null : String(file.duration_seconds),
    passage_id: passage.id,
    passage_code: passage.code,
    passage_attempt: Number(file.passage_attempt ?? 1),
    grade: Number(file.grade ?? 2),
    gender: String(file.gender ?? 'unknown'),
    noise_level: String(file.noise_level ?? 'quiet'),
    ingested_at: nowIso(),
    withdrawn_at: null,
    withdrawn_reason: null,
  }
  state.recordings.unshift(rec)
  for (const layer of ['layer_1', 'layer_2'] as const) {
    state.tasks.push({
      id: `t_${uid()}`,
      layer,
      status: 'available',
      checked_out_at: null,
      lease_expires_at: null,
      recording_id: recordingId,
      passage_code: passage.code,
      duration_seconds: file.duration_seconds,
      audio_url: file.audio_url || DEMO_AUDIO_URL,
      tokens: layer === 'layer_2' ? clone(passage.tokens) : null,
      payload: null,
      submitted_by_id: null,
      submitted_by_email: null,
      submitted_at: null,
      assigned_to_id: null,
      assigned_to_email: null,
    })
  }
  return recordingId
}

function publicTask(task: MockTask): Task {
  return clone({
    id: task.id,
    layer: task.layer,
    status: task.status,
    checked_out_at: task.checked_out_at,
    lease_expires_at: task.lease_expires_at,
    recording_id: task.recording_id,
    passage_code: task.passage_code,
    duration_seconds: task.duration_seconds,
    audio_url: task.audio_url,
    tokens: task.tokens,
    assigned_to_id: task.assigned_to_id,
    assigned_to_email: task.assigned_to_email,
  })
}

export const demoApi = {
  login(email: string, password: string): Promise<Me> {
    return Promise.resolve(
      withState((state) => {
        const user = state.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase())
        if (!user || !user.is_active || state.passwords[user.id] !== password) {
          throw new ApiError(401, 'Invalid email or password')
        }
        state.sessionUserId = user.id
        return clone(user)
      }),
    )
  },

  logout(): Promise<void> {
    return Promise.resolve(withState((state) => void (state.sessionUserId = null)))
  },

  me(): Promise<Me> {
    return Promise.resolve().then(() => withState((state) => clone(ensureSession(state))))
  },

  stats(): Promise<Stats> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const tasks = state.tasks.filter((t) => t.status !== 'withdrawn')
        return {
          recordings_total: state.recordings.length,
          tasks_available: tasks.filter((t) => t.status === 'available').length,
          tasks_in_progress: tasks.filter((t) => t.status === 'in_progress').length,
          tasks_submitted: tasks.filter((t) => t.status === 'submitted').length,
          annotators: state.users.filter((u) => u.role === 'annotator').length,
          last_export_at: state.lastExportAt,
        }
      }),
    )
  },

  recordings(): Promise<RecordingRow[]> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return state.recordings.map((r) => ({
          ...clone(r),
          task_statuses: recordingTaskStatuses(state, r.id),
        }))
      }),
    )
  },

  withdraw(id: string, reason: string): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const rec = state.recordings.find((r) => r.id === id)
        if (!rec) throw new ApiError(404, 'Recording not found')
        rec.withdrawn_at = nowIso()
        rec.withdrawn_reason = reason
        for (const task of state.tasks.filter((t) => t.recording_id === id && t.status !== 'submitted')) {
          task.status = 'withdrawn'
        }
      }),
    )
  },

  deleteRecording(id: string, force = false): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const hasSubmitted = state.tasks.some((t) => t.recording_id === id && t.status === 'submitted')
        if (hasSubmitted && !force) throw new ApiError(409, 'This recording has submitted annotations')
        state.recordings = state.recordings.filter((r) => r.id !== id)
        state.tasks = state.tasks.filter((t) => t.recording_id !== id)
      }),
    )
  },

  users(): Promise<UserRow[]> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return clone(state.users)
      }),
    )
  },

  createUser(body: { email: string; password: string; can_layer_1: boolean; can_layer_2: boolean }): Promise<UserRow> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        if (body.password.length < 8) throw new ApiError(422, 'Password must be at least 8 characters')
        if (state.users.some((u) => u.email.toLowerCase() === body.email.trim().toLowerCase())) {
          throw new ApiError(409, 'Email already exists')
        }
        const created: UserRow = {
          id: `u_${uid()}`,
          email: body.email.trim().toLowerCase(),
          role: 'annotator',
          can_layer_1: body.can_layer_1,
          can_layer_2: body.can_layer_2,
          is_active: true,
          created_at: nowIso(),
        }
        state.users.push(created)
        state.passwords[created.id] = body.password
        return clone(created)
      }),
    )
  },

  updateUser(id: string, body: Partial<Pick<UserRow, 'is_active' | 'can_layer_1' | 'can_layer_2'>>): Promise<UserRow> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const row = state.users.find((u) => u.id === id && u.role === 'annotator')
        if (!row) throw new ApiError(404, 'Annotator not found')
        Object.assign(row, body)
        return clone(row)
      }),
    )
  },

  resetPassword(id: string, password: string): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        if (password.length < 8) throw new ApiError(422, 'Password must be at least 8 characters')
        if (!state.users.some((u) => u.id === id && u.role === 'annotator')) throw new ApiError(404, 'Annotator not found')
        state.passwords[id] = password
      }),
    )
  },

  passages(): Promise<Passage[]> {
    return Promise.resolve(
      withState((state) => {
        ensureSession(state)
        return clone(passageWithUsage(state))
      }),
    )
  },

  createPassage(body: {
    code: string
    title: string
    urdu_text: string
    title_urdu?: string | null
    title_en?: string | null
    level?: string | null
    grade?: number | null
  }): Promise<Passage> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const code = body.code.trim().toUpperCase()
        if (state.passages.some((p) => p.code === code)) throw new ApiError(409, 'Passage code already exists')
        const created: Passage = {
          id: `p_${uid()}`,
          code,
          title: body.title.trim(),
          title_urdu: body.title_urdu ?? body.title.trim(),
          title_en: body.title_en ?? null,
          level: body.level ?? null,
          grade: body.grade ?? null,
          urdu_text: body.urdu_text.trim(),
          created_at: nowIso(),
          tokens: makeTokens(body.urdu_text),
          recording_count: 0,
        }
        state.passages.push(created)
        return clone(created)
      }),
    )
  },

  deletePassage(id: string): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const used = state.recordings.some((r) => r.passage_id === id)
        if (used) throw new ApiError(409, 'Delete recordings that use this passage first')
        state.passages = state.passages.filter((p) => p.id !== id)
      }),
    )
  },

  async previewPassagesPdf(file: File): Promise<PassagePdfPreview> {
    withState((state) => {
      assertAdmin(ensureSession(state))
    })
    if (!file.name.toLowerCase().endsWith('.pdf')) throw new ApiError(400, 'Upload a .pdf file')
    const text = await file.text()
    const header = /^(?:Passage\s+)?(P\d{2})\b\s*[:.\-|–—]?\s*(.*)$/i
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
    type Draft = { code: string; title: string; body: string[] }
    const drafts: Draft[] = []
    let cur: Draft | null = null
    const flush = () => {
      if (!cur) return
      const paras = cur.body.map((l) => l.trim())
      while (paras.length && !paras[0]) paras.shift()
      while (paras.length && !paras[paras.length - 1]) paras.pop()
      let title = cur.title.trim()
      if (!title && paras.length) title = paras.shift() || ''
      while (paras.length && !paras[0]) paras.shift()
      const urdu = paras.join('\n').trim()
      if (!title || !urdu.split(/\s+/).filter(Boolean).length) {
        throw new ApiError(422, `Passage ${cur.code} is incomplete`)
      }
      drafts.push({ code: cur.code, title, body: [urdu] })
      cur = null
    }
    for (const raw of lines) {
      const line = raw.trim()
      const m = line ? header.exec(line) : null
      if (m) {
        flush()
        cur = { code: m[1].toUpperCase(), title: (m[2] || '').trim(), body: [] }
        continue
      }
      if (cur) cur.body.push(raw.replace(/\s+$/, ''))
    }
    flush()
    if (!drafts.length) {
      const stamp = Date.now().toString(36).slice(-4).toUpperCase()
      drafts.push(
        { code: `D${stamp[0] || '0'}1`, title: `${file.name} · passage 1`, body: ['ڈیمو پاسیج ایک دو تین'] },
        { code: `D${stamp[0] || '0'}2`, title: `${file.name} · passage 2`, body: ['ڈیمو پاسیج چار پانچ چھ'] },
      )
    }
    const seen = new Set<string>()
    for (const d of drafts) {
      if (seen.has(d.code)) throw new ApiError(422, `Duplicate passage code ${d.code} inside the PDF`)
      seen.add(d.code)
    }
    return withState((state) => ({
      filename: file.name,
      passages: drafts.map((d) => {
        const existing = state.passages.find((p) => p.code === d.code)
        return {
          code: d.code,
          title: d.title,
          title_urdu: d.title,
          title_en: null,
          level: null,
          grade: null,
          urdu_text: d.body[0],
          word_count: d.body[0].split(/\s+/).filter(Boolean).length,
          status: existing ? ('exists' as const) : ('new' as const),
          existing_title: existing?.title ?? null,
        }
      }),
    }))
  },

  confirmPassagesPdf(body: {
    filename: string
    passages: {
      code: string
      title: string
      urdu_text: string
      title_urdu?: string | null
      title_en?: string | null
      level?: string | null
      grade?: number | null
    }[]
  }): Promise<PassageUploadResult> {
    return Promise.resolve(
      withState((state) => {
        assertAdmin(ensureSession(state))
        if (!body.passages.length) throw new ApiError(422, 'Select at least one passage to create')
        const created: Passage[] = []
        const skipped: { code: string; reason: string }[] = []
        const seen = new Set<string>()
        for (const entry of body.passages) {
          const code = entry.code.trim().toUpperCase()
          if (seen.has(code)) throw new ApiError(422, `Duplicate passage code ${code} in confirmation`)
          seen.add(code)
          if (state.passages.some((p) => p.code === code)) {
            skipped.push({
              code,
              reason: 'already exists — left unchanged to keep printed-word tokens consistent',
            })
            continue
          }
          const urdu = entry.urdu_text.trim()
          const row: Passage = {
            id: `p_${uid()}`,
            code,
            title: entry.title.trim(),
            title_urdu: entry.title_urdu ?? entry.title.trim(),
            title_en: entry.title_en ?? null,
            level: entry.level ?? null,
            grade: entry.grade ?? null,
            urdu_text: urdu,
            created_at: nowIso(),
            tokens: makeTokens(urdu),
            recording_count: 0,
          }
          state.passages.push(row)
          created.push(clone(row))
        }
        return {
          filename: body.filename,
          parsed_count: body.passages.length,
          created,
          skipped,
        }
      }),
    )
  },

  scan(): Promise<ScanFile[]> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return clone(state.incomingFiles)
      }),
    )
  },

  ingest(filename: string, body: Record<string, unknown>): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const f = state.incomingFiles.find((x) => x.filename === filename)
        if (!f) throw new ApiError(404, 'File not found in incoming folder')
        const passage = state.passages.find((p) => p.id === String(body.passage_id ?? ''))
        if (!passage) throw new ApiError(422, 'Invalid passage')
        addRecordingWithTasks(state, passage, {
          filename,
          duration_seconds: f.duration_seconds,
          passage_attempt: Number(body.passage_attempt ?? 1),
          grade: Number(body.grade ?? 2),
          gender: String(body.gender ?? 'unknown'),
          noise_level: String(body.noise_level ?? 'quiet'),
        })
        state.incomingFiles = state.incomingFiles.filter((x) => x.filename !== filename)
      }),
    )
  },

  takeNext(layer: Layer): Promise<Task> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        if (user.role !== 'annotator') throw new ApiError(403, 'Annotator access required')
        if ((layer === 'layer_1' && !user.can_layer_1) || (layer === 'layer_2' && !user.can_layer_2)) {
          throw new ApiError(403, 'You are not eligible for this layer')
        }
        const existing = currentTaskForUser(state, user.id)
        if (existing) throw new ApiError(409, 'You already have a task checked out.')
        // Admin Assignments only — no open pool.
        const candidates = state.tasks.filter(
          (t) => t.layer === layer && t.status === 'available' && t.assigned_to_id === user.id,
        )
        const next = candidates[0]
        if (!next) throw new ApiError(404, 'No tasks are available')
        next.status = 'in_progress'
        next.checked_out_at = nowIso()
        next.lease_expires_at = new Date(Date.now() + LEASE_MS).toISOString()
        state.currentTaskByUser[user.id] = next.id
        return publicTask(next)
      }),
    )
  },

  currentTask(): Promise<Task | null> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        const task = currentTaskForUser(state, user.id)
        if (!task) return null
        task.lease_expires_at = new Date(Date.now() + LEASE_MS).toISOString()
        return publicTask(task)
      }),
    )
  },

  myAssignedTasks(): Promise<Task[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        if (user.role !== 'annotator') throw new ApiError(403, 'Annotator access required')
        return state.tasks
          .filter((t) => t.status === 'available' && t.assigned_to_id === user.id)
          .map((t) => publicTask(t))
      }),
    )
  },

  myWork(): Promise<import('./types').MyWorkOut> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        if (user.role !== 'annotator') throw new ApiError(403, 'Annotator access required')
        const remainingTasks = state.tasks.filter(
          (t) =>
            t.assigned_to_id === user.id &&
            (t.status === 'available' || t.status === 'in_progress'),
        )
        const submittedTasks = state.tasks
          .filter((t) => t.status === 'submitted' && t.submitted_by_id === user.id)
          .slice()
          .sort((a, b) => (b.submitted_at ?? '').localeCompare(a.submitted_at ?? ''))
        const rec = (id: string) => state.recordings.find((r) => r.id === id)
        const toItem = (t: (typeof state.tasks)[0], summary?: string | null) => ({
          id: t.id,
          layer: t.layer,
          status: t.status,
          recording_id: t.recording_id,
          source_ref: rec(t.recording_id)?.source_ref ?? '—',
          passage_code: t.passage_code,
          duration_seconds: t.duration_seconds,
          submitted_at: t.submitted_at ?? null,
          summary: summary ?? null,
        })
        const inProgress = remainingTasks.filter((t) => t.status === 'in_progress').length
        const available = remainingTasks.filter((t) => t.status === 'available').length
        return {
          counts: {
            remaining: available + inProgress,
            in_progress: inProgress,
            submitted: submittedTasks.length,
            total: available + inProgress + submittedTasks.length,
          },
          remaining: remainingTasks.map((t) => toItem(t)),
          submitted: submittedTasks.map((t) => {
            const payload = (t.payload ?? {}) as Record<string, unknown>
            let summary = '—'
            if (t.layer === 'layer_1') {
              const text = String(payload.transcript_urdu ?? '').trim()
              summary = text ? (text.length > 80 ? `${text.slice(0, 80)}…` : text) : 'Empty transcript'
            } else {
              const words = (payload.words as { is_error?: boolean }[] | undefined) ?? []
              summary = `${words.length} words · ${words.filter((w) => w.is_error).length} marked error`
            }
            return toItem(t, summary)
          }),
        }
      }),
    )
  },

  assignableRecordings(): Promise<AssignableRecording[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return state.recordings
          .filter((r) => !r.withdrawn_at)
          .map((r) => {
            const l1 = tasksForLayer(state, r.id, 'layer_1')
            const l2 = tasksForLayer(state, r.id, 'layer_2')
            return {
              id: r.id,
              source_ref: r.source_ref,
              passage_code: r.passage_code,
              grade: r.grade,
              withdrawn_at: r.withdrawn_at,
              layer_1_status: layerStatusLabel(l1),
              layer_2_status: layerStatusLabel(l2),
              layer_1_assigned_to: assigneeEmails(state, r.id, 'layer_1'),
              layer_2_assigned_to: assigneeEmails(state, r.id, 'layer_2'),
              audio_url: `/api/audio/${r.id}`,
            }
          })
      }),
    )
  },

  assignTasks(body: AssignTasksIn): Promise<AssignTasksResult> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const annotator = state.users.find((u) => u.id === body.annotator_id && u.role === 'annotator' && u.is_active)
        if (!annotator) throw new ApiError(404, 'Annotator not found')

        const layers: Layer[] = body.layer === 'both' ? ['layer_1', 'layer_2'] : [body.layer]
        const requested = body.scope === 'recordings' ? (body.recording_ids ?? []).length : 0
        const recordingIds = scopeRecordingIds(state, body)
        let assigned = 0
        let skipped = body.scope === 'recordings' ? (requested - recordingIds.size) * layers.length : 0

        for (const recordingId of recordingIds) {
          for (const layer of layers) {
            const group = tasksForLayer(state, recordingId, layer)
            const allowed = layer === 'layer_1' ? annotator.can_layer_1 : annotator.can_layer_2
            if (!allowed || holdsTask(group, annotator.id)) {
              skipped += 1
              continue
            }
            const free = group.find((t) => !t.assigned_to_id && t.status === 'available')
            if (free) {
              free.assigned_to_id = annotator.id
              free.assigned_to_email = annotator.email
            } else {
              state.tasks.push(newAssignmentTask(state, recordingId, layer, annotator))
            }
            assigned += 1
          }
        }
        return { assigned, skipped }
      }),
    )
  },

  unassignTasks(body: AssignTasksIn): Promise<AssignTasksResult> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const layers: Layer[] = body.layer === 'both' ? ['layer_1', 'layer_2'] : [body.layer]
        const recordingIds = scopeRecordingIds(state, body)
        let assigned = 0
        let skipped = 0
        const dropIds = new Set<string>()

        for (const recordingId of recordingIds) {
          for (const layer of layers) {
            const group = state.tasks.filter((t) => t.recording_id === recordingId && t.layer === layer)
            const removable: MockTask[] = []
            for (const task of group) {
              if (task.assigned_to_id !== body.annotator_id) continue
              if (task.status === 'withdrawn' || task.status === 'submitted') {
                skipped += 1
                continue
              }
              removable.push(task)
            }
            const stayers = group.filter((t) => !removable.includes(t) && t.status !== 'withdrawn')
            removable.forEach((task, index) => {
              const drop = stayers.length > 0 || index < removable.length - 1
              delete state.drafts[task.id]
              if (task.status === 'in_progress') {
                task.status = 'available'
                task.checked_out_at = null
                task.lease_expires_at = null
                for (const [userId, taskId] of Object.entries(state.currentTaskByUser)) {
                  if (taskId === task.id) state.currentTaskByUser[userId] = null
                }
              }
              if (drop) dropIds.add(task.id)
              else {
                task.assigned_to_id = null
                task.assigned_to_email = null
              }
              assigned += 1
            })
          }
        }
        if (dropIds.size) state.tasks = state.tasks.filter((t) => !dropIds.has(t.id))
        return { assigned, skipped }
      }),
    )
  },

  release(taskId: string): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        const task = state.tasks.find((t) => t.id === taskId)
        if (!task) throw new ApiError(404, 'Task not found')
        if (state.currentTaskByUser[user.id] !== taskId) throw new ApiError(403, 'This task is not checked out to you')
        task.status = 'available'
        task.checked_out_at = null
        task.lease_expires_at = null
        state.currentTaskByUser[user.id] = null
        delete state.drafts[taskId]
      }),
    )
  },

  submit(taskId: string, _layer: Layer, body: unknown): Promise<void> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        const task = state.tasks.find((t) => t.id === taskId)
        if (!task) throw new ApiError(404, 'Task not found')
        if (state.currentTaskByUser[user.id] !== taskId) throw new ApiError(403, 'This task is not checked out to you')
        task.status = 'submitted'
        task.payload = clone(body)
        task.lease_expires_at = null
        task.submitted_by_id = user.id
        task.submitted_by_email = user.email
        task.submitted_at = nowIso()
        state.currentTaskByUser[user.id] = null
        delete state.drafts[taskId]
      }),
    )
  },

  submissions(): Promise<SubmissionRow[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return state.tasks
          .filter((t) => t.status === 'submitted')
          .map((t) => toSubmissionRow(state, t))
          .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
      }),
    )
  },

  getSubmission(id: string): Promise<SubmissionDetail> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const task = state.tasks.find((t) => t.id === id && t.status === 'submitted')
        if (!task) throw new ApiError(404, 'Submission not found')
        return toSubmissionDetail(state, task)
      }),
    )
  },

  submissionStats(): Promise<SubmissionStats> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const submitted = state.tasks.filter((t) => t.status === 'submitted')
        const l1 = submitted.filter((t) => t.layer === 'layer_1')
        const l2 = submitted.filter((t) => t.layer === 'layer_2')
        const l1Rec = new Set(l1.map((t) => t.recording_id))
        const l2Rec = new Set(l2.map((t) => t.recording_id))
        const nonError = new Set(state.errorTags.filter((t) => t.countsAsError === false).map((t) => t.code))
        const tagTotals: Record<string, number> = {}
        const wrong: Record<string, { count: number; tags: Record<string, number>; taskIds: Set<string> }> = {}
        let sub = 0
        let omi = 0
        let ins = 0
        let other = 0
        const wers: number[] = []
        for (const task of l2) {
          const m = layer2MetricsFromTask(state, task)
          wers.push(m.word_error_rate)
          sub += m.sub_count
          omi += m.omi_count
          ins += m.ins_count
          other += m.other_error_count
          const payload = (task.payload ?? {}) as {
            words?: { word_index: number; is_error?: boolean; error_tag?: string | null }[]
            insertions?: unknown[]
          }
          tagTotals.INS = (tagTotals.INS ?? 0) + (payload.insertions ?? []).length
          const passage = state.passages.find((p) => p.code === task.passage_code)
          const printed = new Map((passage?.tokens ?? []).map((t) => [t.word_index, t.printed_word]))
          for (const w of payload.words ?? []) {
            if (!w.is_error) continue
            if (w.error_tag && nonError.has(w.error_tag)) continue
            if (w.error_tag) tagTotals[w.error_tag] = (tagTotals[w.error_tag] ?? 0) + 1
            const word = (printed.get(w.word_index) || '').trim() || `#${w.word_index}`
            if (!wrong[word]) wrong[word] = { count: 0, tags: {}, taskIds: new Set() }
            wrong[word].count += 1
            wrong[word].taskIds.add(task.id)
            if (w.error_tag) wrong[word].tags[w.error_tag] = (wrong[word].tags[w.error_tag] ?? 0) + 1
          }
        }
        const rows = submitted.map((t) => toSubmissionRow(state, t))
        return {
          layer_1_count: l1.length,
          layer_2_count: l2.length,
          both_layers_count: [...l1Rec].filter((id) => l2Rec.has(id)).length,
          mean_word_error_rate: wers.length
            ? Math.round((wers.reduce((a, b) => a + b, 0) / wers.length) * 10000) / 10000
            : null,
          total_insertions: ins,
          tag_counts: Object.entries(tagTotals)
            .map(([code, count]) => ({ code, count }))
            .sort((a, b) => b.count - a.count),
          sub_count: sub,
          omi_count: omi,
          ins_count: ins,
          other_error_count: other,
          top_wrong_words: Object.entries(wrong)
            .map(([word, info]) => {
              const top = Object.entries(info.tags).sort((a, b) => b[1] - a[1])[0]
              return {
                word,
                count: info.count,
                top_tag: top ? top[0] : null,
                task_ids: [...info.taskIds],
              }
            })
            .sort((a, b) => b.count - a.count)
            .slice(0, 20),
          grades: [...new Set(rows.map((r) => r.grade).filter((g): g is number => g != null))].sort(
            (a, b) => a - b,
          ),
          annotators: [...new Set(rows.map((r) => r.submitted_by_email))].sort(),
          passage_codes: [...new Set(rows.map((r) => r.passage_code))].sort(),
        }
      }),
    )
  },

  getDraft(taskId: string): Promise<DraftOut | null> {
    return Promise.resolve(
      withState((state) => {
        ensureSession(state)
        return clone(state.drafts[taskId] ?? null)
      }),
    )
  },

  saveDraft(taskId: string, payload: unknown): Promise<DraftSaved> {
    return Promise.resolve(
      withState((state) => {
        const user = ensureSession(state)
        if (state.currentTaskByUser[user.id] !== taskId) throw new ApiError(409, 'Task is not checked out to you')
        const updated_at = nowIso()
        const lease_expires_at = new Date(Date.now() + LEASE_MS).toISOString()
        state.drafts[taskId] = { payload: clone(payload), updated_at }
        const task = state.tasks.find((t) => t.id === taskId)
        if (task) task.lease_expires_at = lease_expires_at
        return { updated_at, lease_expires_at }
      }),
    )
  },

  errorTags(): Promise<ErrorTag[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        ensureSession(state)
        return clone(state.errorTags)
      }),
    )
  },

  createErrorTag(body: { code: string; label: string; countsAsError: boolean | null }): Promise<ErrorTag> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const code = body.code.trim().toUpperCase()
        const label = body.label.trim()
        if (!/^[A-Z0-9_]{1,12}$/.test(code)) {
          throw new ApiError(422, 'Code must be 1–12 letters, digits, or underscores')
        }
        if (!label) throw new ApiError(422, 'Label is required')
        if (state.errorTags.some((t) => t.code === code)) throw new ApiError(409, 'That code already exists')
        const created: ErrorTag = { code, label, countsAsError: body.countsAsError }
        state.errorTags.push(created)
        return clone(created)
      }),
    )
  },

  deleteErrorTag(code: string): Promise<void> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const idx = state.errorTags.findIndex((t) => t.code === code)
        if (idx < 0) throw new ApiError(404, 'Option not found')
        state.errorTags.splice(idx, 1)
      }),
    )
  },

  koboConfig(): Promise<KoboConfig> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const creds = loadKoboCredentials()
        const { kobo } = state
        const base =
          kobo.mode === 'live'
            ? creds.server === 'eu'
              ? 'https://eu.kobotoolbox.org'
              : 'https://kf.kobotoolbox.org'
            : kobo.base_url
        return {
          mode: kobo.mode,
          base_url: base,
          asset_uid: kobo.mode === 'live' ? creds.asset_uid : kobo.asset_uid,
          connected: kobo.mode === 'live' ? Boolean(creds.api_token && creds.asset_uid) : kobo.connected,
          last_synced_at: kobo.last_synced_at,
          pending_count: kobo.submissions.filter((s) => !s.imported).length,
          imported_count: kobo.submissions.filter((s) => s.imported).length,
          token_preview: kobo.mode === 'live' ? maskToken(creds.api_token) : null,
        }
      }),
    )
  },

  koboSaveCredentials(creds: KoboCredentials): Promise<KoboConfig> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        saveKoboCredentials(creds)
        state.kobo.mode = 'live'
        state.kobo.asset_uid = creds.asset_uid.trim()
        state.kobo.base_url = creds.server === 'eu' ? 'https://eu.kobotoolbox.org' : 'https://kf.kobotoolbox.org'
        state.kobo.connected = Boolean(creds.api_token.trim() && creds.asset_uid.trim())
      }),
    ).then(() => demoApi.koboConfig())
  },

  koboSetMode(mode: KoboMode): Promise<KoboConfig> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        state.kobo.mode = mode
        if (mode === 'mock') {
          state.kobo.connected = true
          state.kobo.base_url = 'https://kf.kobotoolbox.org'
          state.kobo.asset_uid = state.kobo.asset_uid || 'aDemoUrduReadingForm'
        }
      }),
    ).then(() => demoApi.koboConfig())
  },

  async koboTestConnection(): Promise<{ ok: true; count: number }> {
    const state = readState()
    assertAdmin(ensureSession(state))
    return testKoboConnection(loadKoboCredentials())
  },

  async koboSync(): Promise<KoboSubmissionRow[]> {
    const state = readState()
    const user = ensureSession(state)
    assertAdmin(user)

    if (state.kobo.mode === 'mock') {
      state.kobo.connected = true
      state.kobo.last_synced_at = nowIso()
      writeState(state)
      return clone(state.kobo.submissions).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
    }

    const creds = loadKoboCredentials()
    const remote = await fetchKoboSubmissions(creds)
    const importedById = new Map(state.kobo.submissions.filter((s) => s.imported).map((s) => [s.id, s]))
    const importedByFile = new Set(
      state.recordings.map((r) => r.source_ref).concat(
        state.kobo.submissions.filter((s) => s.imported).map((s) => s.audio_filename),
      ),
    )

    state.kobo.submissions = remote.map((row) => {
      const prev = importedById.get(row.id)
      const already = Boolean(prev?.imported) || importedByFile.has(row.audio_filename)
      return {
        ...row,
        imported: already,
        source: 'live' as const,
        audio_url: prev?.audio_url ?? null,
      }
    })
    state.kobo.connected = true
    state.kobo.asset_uid = creds.asset_uid.trim()
    state.kobo.base_url = creds.server === 'eu' ? 'https://eu.kobotoolbox.org' : 'https://kf.kobotoolbox.org'
    state.kobo.last_synced_at = nowIso()
    writeState(state)
    return clone(state.kobo.submissions).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
  },

  koboList(): Promise<KoboSubmissionRow[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return clone(state.kobo.submissions).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
      }),
    )
  },

  async koboImport(ids: string[]): Promise<KoboImportResult> {
    if (!ids.length) throw new ApiError(422, 'Select at least one Kobo submission')
    const state = readState()
    const user = ensureSession(state)
    assertAdmin(user)
    const creds = loadKoboCredentials()

    let imported = 0
    let skipped = 0
    let passages_created = 0
    let recordings_created = 0
    let tasks_created = 0

    for (const id of ids) {
      const sub = state.kobo.submissions.find((s) => s.id === id)
      if (!sub) {
        skipped += 1
        continue
      }
      if (sub.imported) {
        skipped += 1
        continue
      }
      if (state.recordings.some((r) => r.source_ref === sub.audio_filename)) {
        sub.imported = true
        skipped += 1
        continue
      }

      let audioUrl = sub.audio_url || ''
      if (!audioUrl && sub.audio_remote_url && creds.api_token) {
        try {
          audioUrl = await downloadKoboAudio(sub.audio_remote_url, creds.api_token)
          sub.audio_url = audioUrl
        } catch {
          audioUrl = DEMO_AUDIO_URL
        }
      }
      if (!audioUrl) audioUrl = DEMO_AUDIO_URL

      const titleNeedle = (sub.passage_title || '').trim().toLowerCase()
      const levelNeedle = (sub.passage_level || '').trim().toLowerCase()
      const matched =
        state.passages.find((p) => p.code === sub.passage_code) ||
        state.passages.find((p) => {
          const labels = [p.title_en, p.title_urdu, p.title, p.code]
            .filter(Boolean)
            .map((s) => String(s).trim().toLowerCase())
          if (!titleNeedle || !labels.includes(titleNeedle)) return false
          if (!levelNeedle) return true
          return (p.level || '').trim().toLowerCase() === levelNeedle
        }) ||
        state.passages.find((p) => {
          const labels = [p.title_en, p.title_urdu, p.title, p.code]
            .filter(Boolean)
            .map((s) => String(s).trim().toLowerCase())
          return Boolean(titleNeedle) && labels.includes(titleNeedle)
        })
      let passage: Passage
      if (matched) {
        passage = matched
      } else {
        passage = {
          id: `p_${uid()}`,
          code: sub.passage_code,
          title: sub.passage_title,
          title_urdu: sub.passage_title,
          title_en: null,
          level: sub.passage_level ?? null,
          grade: null,
          urdu_text: sub.urdu_text,
          created_at: nowIso(),
          tokens: makeTokens(sub.urdu_text),
          recording_count: 0,
        }
        state.passages.push(passage)
        passages_created += 1
      }

      addRecordingWithTasks(state, passage, {
        filename: sub.audio_filename,
        duration_seconds: sub.duration_seconds,
        audio_url: audioUrl,
        passage_attempt: sub.passage_attempt,
        grade: sub.grade,
        gender: sub.gender,
        noise_level: sub.noise_level,
      })
      sub.imported = true
      imported += 1
      recordings_created += 1
      tasks_created += 2
    }

    state.kobo.last_synced_at = nowIso()
    writeState(state)
    return { imported, skipped, passages_created, recordings_created, tasks_created }
  },

  koboResetMockFeed(): Promise<KoboSubmissionRow[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const importedByFilename = new Set(
          state.kobo.submissions.filter((s) => s.imported).map((s) => s.audio_filename),
        )
        const mode = state.kobo.mode
        state.kobo = seedKoboDb()
        state.kobo.mode = mode
        for (const sub of state.kobo.submissions) {
          if (importedByFilename.has(sub.audio_filename) || state.recordings.some((r) => r.source_ref === sub.audio_filename)) {
            sub.imported = true
          }
        }
        state.kobo.last_synced_at = nowIso()
        return clone(state.kobo.submissions)
      }),
    )
  },
}

export async function downloadDemoExport(): Promise<void> {
  const rows = withState((state) => {
    ensureSession(state)
    state.lastExportAt = nowIso()
    return state.tasks.filter((t) => t.status === 'submitted').map((t) => ({
      task_id: t.id,
      layer: t.layer,
      recording_id: t.recording_id,
      submitted_payload: t.payload,
    }))
  })
  const payload = JSON.stringify({ generated_at: nowIso(), submitted: rows }, null, 2)
  const blob = new Blob([payload], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `demo-export-${Date.now()}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function resetDemoState() {
  localStorage.removeItem(KEY)
}
