import { useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api/client'
import type { RecordingUploadMeta } from '../api/types'
import { Alert } from '../components/Alert'

interface RecordingDraft {
  key: string
  file: File
  duration_seconds: number | null
  audio_url: string
  passage_attempt: number
  grade: number
  gender: string
  first_language: string
  school_type: string
  noise_level: 'quiet' | 'moderate' | 'noisy'
  interruption: boolean
  assessor_notes: string
}

const AUDIO_ACCEPT = '.wav,.mp3,.m4a,.ogg,.flac,.webm,audio/*'

function readDuration(objectUrl: string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio()
    audio.preload = 'metadata'
    const done = (value: number | null) => {
      audio.onloadedmetadata = null
      audio.onerror = null
      resolve(value)
    }
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? Math.round(audio.duration * 10) / 10 : null)
    audio.onerror = () => done(null)
    audio.src = objectUrl
  })
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`))
    reader.readAsDataURL(file)
  })
}

export function UploadPassage() {
  const [code, setCode] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [recordings, setRecordings] = useState<RecordingDraft[]>([])
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const previewWords = text.split(/\s+/).filter(Boolean).length

  function updateRecording(key: string, patch: Partial<RecordingDraft>) {
    setRecordings((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  function removeRecording(key: string) {
    setRecordings((all) => {
      const target = all.find((r) => r.key === key)
      if (target?.audio_url.startsWith('blob:')) URL.revokeObjectURL(target.audio_url)
      return all.filter((r) => r.key !== key)
    })
  }

  async function onPickFiles(fileList: FileList | null) {
    if (!fileList?.length) return
    setError(null)
    const next: RecordingDraft[] = []
    for (const file of Array.from(fileList)) {
      const objectUrl = URL.createObjectURL(file)
      const duration = await readDuration(objectUrl)
      next.push({
        key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        duration_seconds: duration,
        audio_url: objectUrl,
        passage_attempt: 1,
        grade: 2,
        gender: '',
        first_language: 'Urdu',
        school_type: 'public',
        noise_level: 'quiet',
        interruption: false,
        assessor_notes: '',
      })
    }
    setRecordings((all) => [...all, ...next])
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      if (!recordings.length) throw new Error('Add at least one recording file')
      const payloadRecordings: RecordingUploadMeta[] = []
      for (const r of recordings) {
        if (!r.gender) throw new Error(`Select gender for ${r.file.name}`)
        // Persistable data URL so demo audio still works after refresh.
        const audio_url = await fileToDataUrl(r.file)
        payloadRecordings.push({
          filename: r.file.name,
          size_bytes: r.file.size,
          duration_seconds: r.duration_seconds,
          audio_url,
          passage_attempt: r.passage_attempt,
          grade: r.grade,
          gender: r.gender,
          first_language: r.first_language,
          school_type: r.school_type,
          noise_level: r.noise_level,
          interruption: r.interruption,
          assessor_notes: r.assessor_notes.trim() || null,
        })
      }

      const result = await api.uploadPassageWithRecordings({
        passage: { code, title, urdu_text: text },
        recordings: payloadRecordings,
      })

      for (const r of recordings) {
        if (r.audio_url.startsWith('blob:')) URL.revokeObjectURL(r.audio_url)
      }
      setCode('')
      setTitle('')
      setText('')
      setRecordings([])
      setSuccess(
        `Uploaded passage ${result.passage.code} with ${result.recordings_created} recording(s) and ${result.tasks_created} tasks.`,
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>Upload passage + recordings</h1>
      <p className="muted">
        Create a passage and attach one or more audio recordings in a single step. On production, prefer{' '}
        <b>Passages</b> + <b>Ingest audio</b> until the upload API is enabled. Each recording gets a Layer 1 and
        Layer 2 task.
      </p>
      <Alert kind="error">{error}</Alert>
      <Alert kind="success">{success}</Alert>

      <form className="panel" onSubmit={onSubmit}>
        <h2 style={{ marginTop: 0 }}>Passage</h2>
        <div className="form-grid">
          <label className="field">
            Code
            <input required placeholder="P17" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <label className="field">
            Title
            <input required value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
        </div>
        <label className="field" style={{ marginTop: '0.75rem' }}>
          Urdu text
          <textarea
            className="urdu"
            dir="rtl"
            lang="ur"
            required
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="muted small-text" style={{ marginTop: '0.35rem' }}>
          {previewWords} words
        </div>

        <h2>Recordings</h2>
        <label className="field" style={{ maxWidth: '28rem' }}>
          Audio files
          <input
            type="file"
            accept={AUDIO_ACCEPT}
            multiple
            onChange={(e) => {
              void onPickFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </label>

        {recordings.length === 0 ? (
          <p className="muted" style={{ marginTop: '0.75rem' }}>
            No recordings selected yet.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.75rem' }}>
            {recordings.map((r) => (
              <div key={r.key} className="panel" style={{ marginBottom: 0, background: '#fafbfc' }}>
                <div className="row">
                  <strong>{r.file.name}</strong>
                  <span className="muted small-text">
                    {(r.file.size / 1024).toFixed(0)} KB
                    {r.duration_seconds != null ? ` · ${r.duration_seconds.toFixed(1)}s` : ''}
                  </span>
                  <div className="spacer" />
                  <button type="button" className="small danger" onClick={() => removeRecording(r.key)}>
                    Remove
                  </button>
                </div>
                <div className="form-grid" style={{ marginTop: '0.75rem' }}>
                  <label className="field">
                    Passage attempt
                    <select
                      value={r.passage_attempt}
                      onChange={(e) => updateRecording(r.key, { passage_attempt: Number(e.target.value) })}
                    >
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                    </select>
                  </label>
                  <label className="field">
                    Grade
                    <input
                      type="number"
                      min={1}
                      max={12}
                      required
                      value={r.grade}
                      onChange={(e) => updateRecording(r.key, { grade: Number(e.target.value) })}
                    />
                  </label>
                  <label className="field">
                    Gender
                    <select
                      required
                      value={r.gender}
                      onChange={(e) => updateRecording(r.key, { gender: e.target.value })}
                    >
                      <option value="" disabled>
                        Select…
                      </option>
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                    </select>
                  </label>
                  <label className="field">
                    First language
                    <input
                      required
                      value={r.first_language}
                      onChange={(e) => updateRecording(r.key, { first_language: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    School type
                    <input
                      required
                      value={r.school_type}
                      onChange={(e) => updateRecording(r.key, { school_type: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    Noise level
                    <select
                      value={r.noise_level}
                      onChange={(e) =>
                        updateRecording(r.key, { noise_level: e.target.value as RecordingDraft['noise_level'] })
                      }
                    >
                      <option value="quiet">Quiet</option>
                      <option value="moderate">Moderate</option>
                      <option value="noisy">Noisy</option>
                    </select>
                  </label>
                  <label className="check" style={{ marginTop: '1.4rem' }}>
                    <input
                      type="checkbox"
                      checked={r.interruption}
                      onChange={(e) => updateRecording(r.key, { interruption: e.target.checked })}
                    />
                    Interruption during recording
                  </label>
                </div>
                <label className="field" style={{ marginTop: '0.75rem' }}>
                  Assessor notes (optional)
                  <textarea
                    rows={2}
                    value={r.assessor_notes}
                    onChange={(e) => updateRecording(r.key, { assessor_notes: e.target.value })}
                  />
                </label>
              </div>
            ))}
          </div>
        )}

        <div className="row" style={{ marginTop: '1rem' }}>
          <button className="primary" type="submit" disabled={busy || recordings.length === 0}>
            {busy ? 'Uploading…' : 'Upload passage + recordings'}
          </button>
          <span className="muted small-text">
            {recordings.length} recording(s) → {recordings.length * 2} tasks
          </span>
        </div>
      </form>
    </>
  )
}
