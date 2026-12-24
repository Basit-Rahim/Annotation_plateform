import type {
  AssignableRecording,
  AssignTasksIn,
  AssignTasksResult,
  DraftOut,
  DraftSaved,
  EditableTask,
  ErrorTag,
  KoboConfig,
  KoboImportResult,
  KoboMode,
  KoboSubmissionRow,
  Layer,
  Me,
  MyWorkOut,
  Passage,
  PassagePdfPreview,
  PassageUploadResult,
  RecordingRow,
  ScanFile,
  Stats,
  SubmissionDetail,
  SubmissionRow,
  SubmissionStats,
  Task,
  UpdateRequest,
  UpdateRequestDetail,
  UpdateRequestRow,
  UpdateRequestStatus,
  UserRow,
} from './types'
import { demoApi, downloadDemoExport } from './mockBackend'

export const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')
/** True only for local demo / mockBackend — never on the production build. */
export const USE_DEMO_BACKEND =
  import.meta.env.VITE_DEMO_BACKEND === 'true' || (import.meta.env.DEV && !API_BASE)

/** Absolute/data/blob URLs pass through; relative paths get the API base. */
export function resolveAudioUrl(path: string): string {
  if (/^(https?:|data:|blob:)/i.test(path)) return path
  return `${API_BASE}${path}`
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

function detailMessage(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail.map((d) => `${(d.loc ?? []).slice(1).join('.')}: ${d.msg}`).join('; ')
  }
  return fallback
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, detailMessage(data, res.statusText))
  return data as T
}

const get = <T>(path: string) => request<T>('GET', path)
const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {})
const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body)
const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body)
const del = (path: string) => request<void>('DELETE', path)


async function postForm<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(API_BASE + path, { method: 'POST', credentials: 'include', body: form })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, detailMessage(data, res.statusText))
  return data as T
}

function notInDemo<T>(): Promise<T> {
  return Promise.reject(new ApiError(501, 'Update requests are not available in demo mode'))
}

export const api = {
  login: (email: string, password: string) =>
    USE_DEMO_BACKEND ? demoApi.login(email, password) : post<Me>('/api/auth/login', { email, password }),
  logout: () => (USE_DEMO_BACKEND ? demoApi.logout() : post<void>('/api/auth/logout')),
  me: () => (USE_DEMO_BACKEND ? demoApi.me() : get<Me>('/api/auth/me')),

  stats: () => (USE_DEMO_BACKEND ? demoApi.stats() : get<Stats>('/api/admin/stats')),
  recordings: () => (USE_DEMO_BACKEND ? demoApi.recordings() : get<RecordingRow[]>('/api/admin/recordings')),
  withdraw: (id: string, reason: string) =>
    USE_DEMO_BACKEND ? demoApi.withdraw(id, reason) : post(`/api/admin/recordings/${id}/withdraw`, { reason }),
  deleteRecording: (id: string, force = false) =>
    USE_DEMO_BACKEND ? demoApi.deleteRecording(id, force) : del(`/api/admin/recordings/${id}${force ? '?force=true' : ''}`),

  users: () => (USE_DEMO_BACKEND ? demoApi.users() : get<UserRow[]>('/api/admin/users')),
  createUser: (body: { email: string; password: string; can_layer_1: boolean; can_layer_2: boolean }) =>
    USE_DEMO_BACKEND ? demoApi.createUser(body) : post<UserRow>('/api/admin/users', body),
  updateUser: (id: string, body: Partial<Pick<UserRow, 'is_active' | 'can_layer_1' | 'can_layer_2'>>) =>
    USE_DEMO_BACKEND ? demoApi.updateUser(id, body) : patch<UserRow>(`/api/admin/users/${id}`, body),
  resetPassword: (id: string, password: string) =>
    USE_DEMO_BACKEND ? demoApi.resetPassword(id, password) : post<void>(`/api/admin/users/${id}/reset-password`, { password }),

  passages: () => (USE_DEMO_BACKEND ? demoApi.passages() : get<Passage[]>('/api/admin/passages')),
  createPassage: (body: { code: string; title: string; urdu_text: string; title_urdu?: string | null; title_en?: string | null; level?: string | null; grade?: number | null }) =>
    USE_DEMO_BACKEND ? demoApi.createPassage(body) : post<Passage>('/api/admin/passages', body),
  deletePassage: (id: string) => (USE_DEMO_BACKEND ? demoApi.deletePassage(id) : del(`/api/admin/passages/${id}`)),
  retokenizePassage: (id: string, urdu_text: string) =>
    USE_DEMO_BACKEND
      ? Promise.reject(new ApiError(501, 'Not in demo'))
      : post<Passage>(`/api/admin/passages/${id}/retokenize`, { urdu_text }),
  previewPassagesPdf: (file: File) => {
    if (USE_DEMO_BACKEND) return demoApi.previewPassagesPdf(file)
    const form = new FormData()
    form.append('file', file)
    return postForm<PassagePdfPreview>('/api/admin/passages/upload-pdf', form)
  },
  confirmPassagesPdf: (body: { filename: string; passages: { code: string; title: string; urdu_text: string; title_urdu?: string | null; title_en?: string | null; level?: string | null; grade?: number | null }[] }) =>
    USE_DEMO_BACKEND
      ? demoApi.confirmPassagesPdf(body)
      : post<PassageUploadResult>('/api/admin/passages/confirm-pdf', body),

  scan: () => (USE_DEMO_BACKEND ? demoApi.scan() : get<ScanFile[]>('/api/admin/ingest/scan')),
  ingest: (filename: string, body: Record<string, unknown>) =>
    USE_DEMO_BACKEND ? demoApi.ingest(filename, body) : post(`/api/admin/ingest/${encodeURIComponent(filename)}`, body),

  takeNext: (layer: Layer) => (USE_DEMO_BACKEND ? demoApi.takeNext(layer) : get<Task>(`/api/pool/next?layer=${layer}`)),
  currentTask: () => (USE_DEMO_BACKEND ? demoApi.currentTask() : get<Task | null>('/api/tasks/current')),
  myAssignedTasks: () => (USE_DEMO_BACKEND ? demoApi.myAssignedTasks() : get<Task[]>('/api/tasks/assigned')),
  myWork: () => (USE_DEMO_BACKEND ? demoApi.myWork() : get<MyWorkOut>('/api/tasks/mine')),
  release: (taskId: string) => (USE_DEMO_BACKEND ? demoApi.release(taskId) : post<void>(`/api/tasks/${taskId}/release`)),
  submit: (taskId: string, layer: Layer, body: unknown) =>
    USE_DEMO_BACKEND ? demoApi.submit(taskId, layer, body) : post(`/api/tasks/${taskId}/submit/${layer}`, body),
  getDraft: (taskId: string) => (USE_DEMO_BACKEND ? demoApi.getDraft(taskId) : get<DraftOut | null>(`/api/tasks/${taskId}/draft`)),
  saveDraft: (taskId: string, payload: unknown) =>
    USE_DEMO_BACKEND ? demoApi.saveDraft(taskId, payload) : put<DraftSaved>(`/api/tasks/${taskId}/draft`, { payload }),
  heartbeat: (taskId: string) =>
    USE_DEMO_BACKEND
      ? Promise.resolve({ lease_expires_at: new Date(Date.now() + 120 * 60_000).toISOString() })
      : post<{ lease_expires_at: string | null }>(`/api/tasks/${taskId}/heartbeat`),

  assignableRecordings: () =>
    USE_DEMO_BACKEND ? demoApi.assignableRecordings() : get<AssignableRecording[]>('/api/admin/assignable-recordings'),
  assignTasks: (body: AssignTasksIn) =>
    USE_DEMO_BACKEND ? demoApi.assignTasks(body) : post<AssignTasksResult>('/api/admin/assignments', body),
  unassignTasks: (body: AssignTasksIn) =>
    USE_DEMO_BACKEND ? demoApi.unassignTasks(body) : post<AssignTasksResult>('/api/admin/assignments/unassign', body),

  errorTags: () => (USE_DEMO_BACKEND ? demoApi.errorTags() : get<ErrorTag[]>('/api/error-tags')),
  createErrorTag: (body: { code: string; label: string; countsAsError: boolean | null }) =>
    USE_DEMO_BACKEND ? demoApi.createErrorTag(body) : post<ErrorTag>('/api/admin/error-tags', body),
  deleteErrorTag: (code: string) =>
    USE_DEMO_BACKEND ? demoApi.deleteErrorTag(code) : del(`/api/admin/error-tags/${encodeURIComponent(code)}`),

  submissions: () => (USE_DEMO_BACKEND ? demoApi.submissions() : get<SubmissionRow[]>('/api/admin/submissions')),
  submissionStats: () =>
    USE_DEMO_BACKEND ? demoApi.submissionStats() : get<SubmissionStats>('/api/admin/submissions/stats'),
  getSubmission: (id: string) =>
    USE_DEMO_BACKEND ? demoApi.getSubmission(id) : get<SubmissionDetail>(`/api/admin/submissions/${id}`),

  koboConfig: () => (USE_DEMO_BACKEND ? demoApi.koboConfig() : get<KoboConfig>('/api/admin/kobo/config')),
  koboSync: () => (USE_DEMO_BACKEND ? demoApi.koboSync() : post<KoboSubmissionRow[]>('/api/admin/kobo/sync')),
  koboList: () => (USE_DEMO_BACKEND ? demoApi.koboList() : get<KoboSubmissionRow[]>('/api/admin/kobo/submissions')),
  koboImport: (ids: string[]) =>
    USE_DEMO_BACKEND ? demoApi.koboImport(ids) : post<KoboImportResult>('/api/admin/kobo/import', { ids }),
  koboResetMockFeed: () =>
    USE_DEMO_BACKEND ? demoApi.koboResetMockFeed() : post<KoboSubmissionRow[]>('/api/admin/kobo/reset-mock'),
  koboSaveCredentials: (creds: import('./koboLive').KoboCredentials) =>
    USE_DEMO_BACKEND ? demoApi.koboSaveCredentials(creds) : post<KoboConfig>('/api/admin/kobo/credentials', creds),
  koboSetMode: (mode: KoboMode) =>
    USE_DEMO_BACKEND ? demoApi.koboSetMode(mode) : post<KoboConfig>('/api/admin/kobo/mode', { mode }),
  // Update requests: not simulated by the demo backend.
  openForEdit: (taskId: string) =>
    USE_DEMO_BACKEND ? notInDemo<EditableTask>() : get<EditableTask>(`/api/tasks/${taskId}/edit`),
  sendUpdateRequest: (taskId: string, payload: unknown, note: string | null) =>
    USE_DEMO_BACKEND
      ? notInDemo<UpdateRequest>()
      : put<UpdateRequest>(`/api/tasks/${taskId}/update-request`, { payload, note }),
  withdrawUpdateRequest: (taskId: string) =>
    USE_DEMO_BACKEND ? notInDemo<void>() : del(`/api/tasks/${taskId}/update-request`),
  updateRequests: (status: Exclude<UpdateRequestStatus, 'withdrawn'> | 'all' = 'pending') =>
    USE_DEMO_BACKEND ? Promise.resolve([]) : get<UpdateRequestRow[]>(`/api/admin/update-requests?status=${status}`),
  pendingUpdateRequestCount: () =>
    USE_DEMO_BACKEND
      ? Promise.resolve({ pending: 0 })
      : get<{ pending: number }>('/api/admin/update-requests/pending-count'),
  getUpdateRequest: (id: string) =>
    USE_DEMO_BACKEND ? notInDemo<UpdateRequestDetail>() : get<UpdateRequestDetail>(`/api/admin/update-requests/${id}`),
  approveUpdateRequest: (id: string, note: string | null) =>
    USE_DEMO_BACKEND ? notInDemo<UpdateRequest>() : post<UpdateRequest>(`/api/admin/update-requests/${id}/approve`, { note }),
  rejectUpdateRequest: (id: string, note: string | null) =>
    USE_DEMO_BACKEND ? notInDemo<UpdateRequest>() : post<UpdateRequest>(`/api/admin/update-requests/${id}/reject`, { note }),

  koboTestConnection: () =>
    USE_DEMO_BACKEND ? demoApi.koboTestConnection() : post<{ ok: true; count: number }>('/api/admin/kobo/test'),
}

/** Download the export as a file, keeping the server-provided filename. */
export async function downloadExport(): Promise<void> {
  if (USE_DEMO_BACKEND) {
    await downloadDemoExport()
    return
  }
  const res = await fetch(`${API_BASE}/api/admin/export`, { credentials: 'include' })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new ApiError(res.status, detailMessage(data, res.statusText))
  }
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'annotations.json'
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function downloadExportCsv(): Promise<void> {
  if (USE_DEMO_BACKEND) {
    throw new ApiError(501, 'CSV export is not available in demo mode')
  }
  const res = await fetch(`${API_BASE}/api/admin/export/csv`, { credentials: 'include' })
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new ApiError(res.status, detailMessage(data, res.statusText))
  }
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'annotations.csv'
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
