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
  RecordingRow,
  ScanFile,
  Stats,
  AssignableRecording,
  AssignTasksIn,
  AssignTasksResult,
  RecordingUploadMeta,
  SubmissionDetail,
  SubmissionRow,
  Task,
  Token,
  UploadPassageResult,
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

const KEY = 'annot:demo:state:v7'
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
      urdu_text: 'یہ ایک ڈیمو عبارت ہے',
      created_at: nowIso(),
      tokens: makeTokens('یہ ایک ڈیمو عبارت ہے'),
      recording_count: 0,
    },
    {
      id: `p_${uid()}`,
      code: 'P02',
      title: 'Demo Passage 2',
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

function recordingTaskStatuses(state: MockState, recordingId: string): Partial<Record<Layer, string>> {
  const layer1 = state.tasks.find((t) => t.recording_id === recordingId && t.layer === 'layer_1')
  const layer2 = state.tasks.find((t) => t.recording_id === recordingId && t.layer === 'layer_2')
  return { layer_1: layer1?.status, layer_2: layer2?.status }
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

function toSubmissionRow(state: MockState, task: MockTask): SubmissionRow {
  const recording = state.recordings.find((r) => r.id === task.recording_id)
  return {
    id: task.id,
    layer: task.layer,
    passage_code: task.passage_code,
    recording_id: task.recording_id,
    source_ref: recording?.source_ref ?? task.recording_id,
    submitted_by_email: task.submitted_by_email ?? 'unknown',
    submitted_at: task.submitted_at ?? task.checked_out_at ?? nowIso(),
    summary: submissionSummary(task),
  }
}

function toSubmissionDetail(state: MockState, task: MockTask): SubmissionDetail {
  return {
    ...toSubmissionRow(state, task),
    duration_seconds: task.duration_seconds,
    audio_url: task.audio_url,
    tokens: clone(task.tokens),
    payload: clone(task.payload),
  }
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

function taskVisibleToAnnotator(task: MockTask, userId: string): boolean {
  return !task.assigned_to_id || task.assigned_to_id === userId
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

  createPassage(body: { code: string; title: string; urdu_text: string }): Promise<Passage> {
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

  uploadPassageWithRecordings(body: {
    passage: { code: string; title: string; urdu_text: string }
    recordings: RecordingUploadMeta[]
  }): Promise<UploadPassageResult> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        const code = body.passage.code.trim().toUpperCase()
        const title = body.passage.title.trim()
        const urdu_text = body.passage.urdu_text.trim()
        if (!code || !title || !urdu_text) throw new ApiError(422, 'Passage code, title and text are required')
        if (state.passages.some((p) => p.code === code)) throw new ApiError(409, 'Passage code already exists')
        if (!body.recordings.length) throw new ApiError(422, 'Add at least one recording')

        const passage: Passage = {
          id: `p_${uid()}`,
          code,
          title,
          urdu_text,
          created_at: nowIso(),
          tokens: makeTokens(urdu_text),
          recording_count: body.recordings.length,
        }
        state.passages.push(passage)

        for (const rec of body.recordings) {
          if (!rec.filename.trim()) throw new ApiError(422, 'Each recording needs a filename')
          if (!rec.gender) throw new ApiError(422, `Select gender for ${rec.filename}`)
          addRecordingWithTasks(state, passage, {
            filename: rec.filename,
            duration_seconds: rec.duration_seconds,
            audio_url: rec.audio_url,
            passage_attempt: rec.passage_attempt,
            grade: rec.grade,
            gender: rec.gender,
            noise_level: rec.noise_level,
          })
        }

        return {
          passage: clone(passage),
          recordings_created: body.recordings.length,
          tasks_created: body.recordings.length * 2,
        }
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
        // Prefer tasks assigned to this annotator, then open pool tasks.
        const candidates = state.tasks.filter(
          (t) => t.layer === layer && t.status === 'available' && taskVisibleToAnnotator(t, user.id),
        )
        const next = candidates.find((t) => t.assigned_to_id === user.id) ?? candidates.find((t) => !t.assigned_to_id)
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

  assignableRecordings(): Promise<AssignableRecording[]> {
    return Promise.resolve().then(() =>
      withState((state) => {
        const user = ensureSession(state)
        assertAdmin(user)
        return state.recordings
          .filter((r) => !r.withdrawn_at)
          .map((r) => {
            const l1 = state.tasks.find((t) => t.recording_id === r.id && t.layer === 'layer_1')
            const l2 = state.tasks.find((t) => t.recording_id === r.id && t.layer === 'layer_2')
            return {
              id: r.id,
              source_ref: r.source_ref,
              passage_code: r.passage_code,
              grade: r.grade,
              withdrawn_at: r.withdrawn_at,
              layer_1_status: l1?.status ?? null,
              layer_2_status: l2?.status ?? null,
              layer_1_assigned_to: l1?.assigned_to_email ?? null,
              layer_2_assigned_to: l2?.assigned_to_email ?? null,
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
        let recordingIds: Set<string>
        if (body.scope === 'all') {
          recordingIds = new Set(state.recordings.filter((r) => !r.withdrawn_at).map((r) => r.id))
        } else if (body.scope === 'passages') {
          const codes = new Set((body.passage_codes ?? []).map((c) => c.toUpperCase()))
          if (!codes.size) throw new ApiError(422, 'Select at least one passage')
          recordingIds = new Set(
            state.recordings.filter((r) => !r.withdrawn_at && codes.has(r.passage_code)).map((r) => r.id),
          )
        } else {
          const ids = body.recording_ids ?? []
          if (!ids.length) throw new ApiError(422, 'Select at least one recording')
          recordingIds = new Set(ids)
        }

        let assigned = 0
        let skipped = 0
        for (const task of state.tasks) {
          if (!recordingIds.has(task.recording_id) || !layers.includes(task.layer)) continue
          if (task.status !== 'available' && task.status !== 'in_progress') {
            skipped += 1
            continue
          }
          if (task.layer === 'layer_1' && !annotator.can_layer_1) {
            skipped += 1
            continue
          }
          if (task.layer === 'layer_2' && !annotator.can_layer_2) {
            skipped += 1
            continue
          }
          task.assigned_to_id = annotator.id
          task.assigned_to_email = annotator.email
          assigned += 1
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
        let recordingIds: Set<string>
        if (body.scope === 'all') {
          recordingIds = new Set(state.recordings.filter((r) => !r.withdrawn_at).map((r) => r.id))
        } else if (body.scope === 'passages') {
          const codes = new Set((body.passage_codes ?? []).map((c) => c.toUpperCase()))
          if (!codes.size) throw new ApiError(422, 'Select at least one passage')
          recordingIds = new Set(
            state.recordings.filter((r) => !r.withdrawn_at && codes.has(r.passage_code)).map((r) => r.id),
          )
        } else {
          const ids = body.recording_ids ?? []
          if (!ids.length) throw new ApiError(422, 'Select at least one recording')
          recordingIds = new Set(ids)
        }

        let assigned = 0
        let skipped = 0
        for (const task of state.tasks) {
          if (!recordingIds.has(task.recording_id) || !layers.includes(task.layer)) continue
          if (!task.assigned_to_id) {
            skipped += 1
            continue
          }
          if (body.annotator_id && task.assigned_to_id !== body.annotator_id) {
            skipped += 1
            continue
          }
          task.assigned_to_id = null
          task.assigned_to_email = null
          assigned += 1
        }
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
        if (code === 'INS') throw new ApiError(409, 'INS cannot be removed (insertion slots use it)')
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

      let passage = state.passages.find((p) => p.code === sub.passage_code)
      if (!passage) {
        passage = {
          id: `p_${uid()}`,
          code: sub.passage_code,
          title: sub.passage_title,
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
