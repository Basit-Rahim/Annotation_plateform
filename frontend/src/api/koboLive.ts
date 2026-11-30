/** Live KoboToolbox.org client (proxied through Vite to avoid CORS). */

export type KoboServer = 'kf' | 'eu'

export interface KoboFieldMap {
  passage_code: string
  passage_title: string
  passage_level: string
  passage_grade: string
  urdu_text: string
  grade: string
  gender: string
  first_language: string
  school_type: string
  noise_level: string
  interruption: string
  assessor_notes: string
  passage_attempt: string
  /** Question name for audio; empty = use first audio attachment. */
  audio: string
}

export interface KoboCredentials {
  server: KoboServer
  asset_uid: string
  api_token: string
  field_map: KoboFieldMap
}

export interface NormalizedKoboRow {
  id: string
  submitted_at: string
  passage_code: string
  passage_title: string
  passage_level: string | null
  urdu_text: string
  audio_filename: string
  audio_remote_url: string | null
  duration_seconds: number | null
  grade: number
  gender: string
  first_language: string
  school_type: string
  noise_level: 'quiet' | 'moderate' | 'noisy'
  interruption: boolean
  assessor_notes: string | null
  passage_attempt: number
}

export const DEFAULT_FIELD_MAP: KoboFieldMap = {
  passage_code: 'passage_code,P_code,passage,passage_id',
  passage_title: 'passage_title,Passage title',
  passage_level: 'form_type,passage_level,Passage level,level,difficulty',
  passage_grade: 'grade,Grade,Grade/Difficulty,grades',
  urdu_text: 'urdu_text,passage_text,printed_text',
  grade: 'class,Class',
  gender: 'Gender,gender,sex',
  first_language: 'first_language,language,L1',
  school_type: 'Organisation,organisation,school_type,school',
  noise_level: 'noise_level,noise',
  interruption: 'interruption,interrupted',
  assessor_notes: 'Enumerator_notes,assessor_notes,notes,comments',
  passage_attempt: 'passage_attempt,attempt',
  audio: 'recording,audio,audio_recording,child_audio',
}

const CREDS_KEY = 'annot:kobo:credentials:v1'

export function loadKoboCredentials(): KoboCredentials {
  try {
    const raw = localStorage.getItem(CREDS_KEY)
    if (!raw) {
      return {
        server: 'kf',
        asset_uid: '',
        api_token: '',
        field_map: { ...DEFAULT_FIELD_MAP },
      }
    }
    const parsed = JSON.parse(raw) as Partial<KoboCredentials>
    return {
      server: parsed.server === 'eu' ? 'eu' : 'kf',
      asset_uid: parsed.asset_uid ?? '',
      api_token: parsed.api_token ?? '',
      field_map: { ...DEFAULT_FIELD_MAP, ...(parsed.field_map ?? {}) },
    }
  } catch {
    return {
      server: 'kf',
      asset_uid: '',
      api_token: '',
      field_map: { ...DEFAULT_FIELD_MAP },
    }
  }
}

export function saveKoboCredentials(creds: KoboCredentials) {
  localStorage.setItem(CREDS_KEY, JSON.stringify(creds))
}

function apiPrefix(server: KoboServer): string {
  return server === 'eu' ? '/kobo-eu' : '/kobo-kf'
}

function mediaPrefix(server: KoboServer): string {
  return server === 'eu' ? '/kobo-kc-eu' : '/kobo-kc'
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Token ${token.trim()}`,
    Accept: 'application/json',
  }
}

function candidates(spec: string): string[] {
  return spec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function pickField(row: Record<string, unknown>, spec: string): string {
  const keys = Object.keys(row)
  for (const name of candidates(spec)) {
    const needle = name.toLowerCase()
    const match = keys.find((k) => {
      const key = k.toLowerCase()
      return key === needle || key.endsWith(`/${needle}`)
    })
    if (match && row[match] != null && String(row[match]).trim() !== '') return String(row[match]).trim()
  }
  return ''
}

function parseGrade(raw: string): number {
  const m = raw.match(/(\d{1,2})/)
  if (!m) return 2
  const n = Number(m[1])
  return Math.max(1, Math.min(12, n))
}

function toNoise(value: string): 'quiet' | 'moderate' | 'noisy' {
  const v = value.toLowerCase()
  if (v.includes('noise') || v.includes('loud')) return 'noisy'
  if (v.includes('mod')) return 'moderate'
  return 'quiet'
}

function toBool(value: string): boolean {
  const v = value.toLowerCase()
  return v === '1' || v === 'true' || v === 'yes' || v === 'y'
}

interface KoboAttachment {
  download_url?: string
  download_large_url?: string
  mimetype?: string
  filename?: string
  media_file_basename?: string
}

function proxyAbsoluteUrl(url: string, server: KoboServer): string {
  try {
    const u = new URL(url)
    if (u.hostname.includes('kc.') || u.pathname.includes('/media/') || u.pathname.includes('/attachment')) {
      return `${mediaPrefix(server)}${u.pathname}${u.search}`
    }
    if (u.hostname.includes('kf.') || u.hostname.includes('kobotoolbox')) {
      return `${apiPrefix(server)}${u.pathname}${u.search}`
    }
  } catch {
    /* relative */
  }
  if (url.startsWith('/')) return `${mediaPrefix(server)}${url}`
  return url
}

function findAudio(
  row: Record<string, unknown>,
  map: KoboFieldMap,
  server: KoboServer,
): { filename: string; remoteUrl: string | null } {
  const attachments = (row._attachments as KoboAttachment[] | undefined) ?? []
  const audioAttachments = attachments.filter(
    (a) => (a.mimetype ?? '').startsWith('audio/') || /\.(wav|mp3|m4a|ogg|flac|webm)$/i.test(a.filename ?? ''),
  )

  const audioField = pickField(row, map.audio)
  if (audioField) {
    const byName = audioAttachments.find(
      (a) => a.filename?.includes(audioField) || a.media_file_basename === audioField || a.filename?.endsWith(audioField),
    )
    if (byName?.download_url || byName?.download_large_url) {
      const remote = byName.download_url || byName.download_large_url || null
      return {
        filename: byName.filename || byName.media_file_basename || audioField,
        remoteUrl: remote ? proxyAbsoluteUrl(remote, server) : null,
      }
    }
    // Field may itself be a URL or relative media path.
    if (/^https?:\/\//i.test(audioField) || audioField.startsWith('/')) {
      return {
        filename: audioField.split('/').pop() || 'kobo-audio.wav',
        remoteUrl: proxyAbsoluteUrl(audioField, server),
      }
    }
  }

  const first = audioAttachments[0]
  if (first?.download_url || first?.download_large_url) {
    const remote = first.download_url || first.download_large_url || null
    return {
      filename: first.filename || first.media_file_basename || `kobo-${row._id ?? 'audio'}.wav`,
      remoteUrl: remote ? proxyAbsoluteUrl(remote, server) : null,
    }
  }

  return {
    filename: audioField || `kobo-${row._id ?? Date.now()}.wav`,
    remoteUrl: null,
  }
}

function normalizeRow(row: Record<string, unknown>, creds: KoboCredentials): NormalizedKoboRow {
  const map = creds.field_map
  const id = String(row._uuid || row.root_uuid || row._id || `kobo_${Date.now()}`)
  const audio = findAudio(row, map, creds.server)
  const passageCode = pickField(row, map.passage_code) || 'KOBOTOOL'
  const urdu = pickField(row, map.urdu_text)
  const title = pickField(row, map.passage_title) || passageCode
  const level = pickField(row, map.passage_level) || null
  const gradeRaw = pickField(row, map.grade)
  const attemptRaw = pickField(row, map.passage_attempt)
  const noiseRaw = pickField(row, map.noise_level)
  const interruptRaw = pickField(row, map.interruption)
  const notes = pickField(row, map.assessor_notes)

  return {
    id,
    submitted_at: String(row._submission_time || row.end || row.start || new Date().toISOString()),
    passage_code: passageCode.toUpperCase(),
    passage_title: title,
    passage_level: level,
    urdu_text: urdu || title,
    audio_filename: audio.filename,
    audio_remote_url: audio.remoteUrl,
    duration_seconds: null,
    grade: parseGrade(gradeRaw),
    gender: (pickField(row, map.gender) || 'unknown').toLowerCase(),
    first_language: pickField(row, map.first_language) || 'Urdu',
    school_type: pickField(row, map.school_type) || 'public',
    noise_level: noiseRaw ? toNoise(noiseRaw) : 'quiet',
    interruption: interruptRaw ? toBool(interruptRaw) : false,
    assessor_notes: notes || null,
    passage_attempt: Number(attemptRaw) || 1,
  }
}

export async function fetchKoboSubmissions(creds: KoboCredentials): Promise<NormalizedKoboRow[]> {
  if (!creds.api_token.trim()) throw new Error('Enter your Kobo API token')
  if (!creds.asset_uid.trim()) throw new Error('Enter your Kobo asset / form UID')

  const base = apiPrefix(creds.server)
  const uid = encodeURIComponent(creds.asset_uid.trim())
  const rows: NormalizedKoboRow[] = []
  let url: string | null = `${base}/api/v2/assets/${uid}/data/?format=json&limit=100`

  while (url) {
    const res = await fetch(url, { headers: authHeaders(creds.api_token) })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`Kobo sync failed (${res.status}): ${text.slice(0, 200) || res.statusText}`)
    }
    const body = (await res.json()) as {
      results?: Record<string, unknown>[]
      next?: string | null
      count?: number
    }
    for (const item of body.results ?? []) {
      rows.push(normalizeRow(item, creds))
    }
    if (body.next) {
      try {
        const nextUrl = new URL(body.next)
        url = `${apiPrefix(creds.server)}${nextUrl.pathname}${nextUrl.search}`
      } catch {
        url = null
      }
    } else {
      url = null
    }
  }

  return rows
}

export async function downloadKoboAudio(remoteUrl: string, token: string): Promise<string> {
  const res = await fetch(remoteUrl, { headers: authHeaders(token) })
  if (!res.ok) throw new Error(`Audio download failed (${res.status}) for ${remoteUrl}`)
  const blob = await res.blob()
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Could not read downloaded audio'))
    reader.readAsDataURL(blob)
  })
}

export async function testKoboConnection(creds: KoboCredentials): Promise<{ ok: true; count: number }> {
  if (!creds.api_token.trim() || !creds.asset_uid.trim()) throw new Error('Token and asset UID are required')
  const base = apiPrefix(creds.server)
  const uid = encodeURIComponent(creds.asset_uid.trim())
  const res = await fetch(`${base}/api/v2/assets/${uid}/data/?format=json&limit=1`, {
    headers: authHeaders(creds.api_token),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Connection failed (${res.status}): ${text.slice(0, 200) || res.statusText}`)
  }
  const body = (await res.json()) as { count?: number }
  return { ok: true, count: body.count ?? 0 }
}
