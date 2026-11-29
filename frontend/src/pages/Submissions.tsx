import { useEffect, useMemo, useState } from 'react'
import { api, errorMessage } from '../api/client'
import type { Layer, SubmissionDetail, SubmissionRow } from '../api/types'
import { Alert } from '../components/Alert'
import { Modal } from '../components/Modal'

const LAYER_LABEL: Record<Layer, string> = { layer_1: 'Layer 1', layer_2: 'Layer 2' }

interface Layer1Payload {
  transcript_urdu?: string
  first_word_mark_seconds?: number | null
  last_word_mark_seconds?: number | null
  boundary_60s_mark_seconds?: number | null
}

interface Layer2Word {
  word_index: number
  is_error: boolean | null
  error_tag: string | null
}

interface Layer2Payload {
  words?: Layer2Word[]
  insertions?: { after_word_index: number; inserted_text: string }[]
  first_word_mark_seconds?: number | null
  last_word_mark_seconds?: number | null
  boundary_60s_mark_seconds?: number | null
}

function MarksLine({ payload }: { payload: Layer1Payload | Layer2Payload }) {
  return (
    <p className="muted small-text">
      Marks · first: {payload.first_word_mark_seconds ?? '—'}s · last: {payload.last_word_mark_seconds ?? '—'}s · 60s:{' '}
      {payload.boundary_60s_mark_seconds ?? '—'}s
    </p>
  )
}

function SubmissionDetailBody({ detail }: { detail: SubmissionDetail }) {
  if (detail.layer === 'layer_1') {
    const payload = (detail.payload ?? {}) as Layer1Payload
    return (
      <>
        <MarksLine payload={payload} />
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="muted small-text" style={{ marginBottom: '0.5rem' }}>
            Transcript
          </div>
          <div className="urdu" dir="rtl" lang="ur">
            {payload.transcript_urdu?.trim() || '—'}
          </div>
        </div>
      </>
    )
  }

  const payload = (detail.payload ?? {}) as Layer2Payload
  const words = payload.words ?? []
  const printed = Object.fromEntries((detail.tokens ?? []).map((t) => [t.word_index, t.printed_word]))
  const insertions = payload.insertions ?? []

  return (
    <>
      <MarksLine payload={payload} />
      <table className="grid">
        <thead>
          <tr>
            <th>#</th>
            <th style={{ textAlign: 'right' }}>Printed word</th>
            <th>Judgement</th>
            <th>Error tag</th>
          </tr>
        </thead>
        <tbody>
          {words.map((w) => (
            <tr key={w.word_index} className={w.is_error ? 'word-row judged-err' : 'word-row judged-ok'}>
              <td className="idx">{w.word_index}</td>
              <td className="word urdu" dir="rtl">
                {printed[w.word_index] ?? '—'}
              </td>
              <td>{w.is_error ? 'Error' : 'Correct'}</td>
              <td>{w.error_tag ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {insertions.length > 0 && (
        <div style={{ marginTop: '0.75rem' }}>
          <strong>Insertions</strong>
          <ul>
            {insertions.map((ins, i) => (
              <li key={`${ins.after_word_index}-${i}`}>
                after word {ins.after_word_index}: <span className="urdu">{ins.inserted_text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

export function Submissions() {
  const [rows, setRows] = useState<SubmissionRow[]>([])
  const [filter, setFilter] = useState<'all' | Layer>('all')
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<SubmissionDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  useEffect(() => {
    api
      .submissions()
      .then(setRows)
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const visible = useMemo(
    () => (filter === 'all' ? rows : rows.filter((r) => r.layer === filter)),
    [rows, filter],
  )

  async function openDetail(row: SubmissionRow) {
    setError(null)
    setLoadingDetail(true)
    try {
      setSelected(await api.getSubmission(row.id))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoadingDetail(false)
    }
  }

  return (
    <>
      <h1>Submissions</h1>
      <p className="muted">Review submitted Layer 1 transcripts and Layer 2 scoring from annotators.</p>
      <Alert kind="error">{error}</Alert>

      <div className="row" style={{ marginBottom: '1rem' }}>
        <label className="field" style={{ width: '12rem' }}>
          Layer
          <select value={filter} onChange={(e) => setFilter(e.target.value as 'all' | Layer)}>
            <option value="all">All</option>
            <option value="layer_1">Layer 1</option>
            <option value="layer_2">Layer 2</option>
          </select>
        </label>
        <span className="muted small-text">{visible.length} submission(s)</span>
      </div>

      {!error && visible.length === 0 ? (
        <p className="muted">
          No submissions yet. When annotators submit Layer 1 or Layer 2 work, it will appear here. (Dashboard → Submitted
          should match this count.)
        </p>
      ) : visible.length === 0 ? null : (
        <table className="data">
          <thead>
            <tr>
              <th>Submitted</th>
              <th>Annotator</th>
              <th>Layer</th>
              <th>Passage</th>
              <th>Recording</th>
              <th>Preview</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.submitted_at).toLocaleString()}</td>
                <td>{r.submitted_by_email}</td>
                <td>
                  <span className="badge submitted">{LAYER_LABEL[r.layer]}</span>
                </td>
                <td>{r.passage_code}</td>
                <td title={r.recording_id}>{r.source_ref}</td>
                <td className={r.layer === 'layer_1' ? 'urdu' : undefined} dir={r.layer === 'layer_1' ? 'rtl' : undefined}>
                  {r.summary}
                </td>
                <td>
                  <button className="small" disabled={loadingDetail} onClick={() => openDetail(r)}>
                    View
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected && (
        <Modal
          title={`${LAYER_LABEL[selected.layer]} · ${selected.passage_code} · ${selected.submitted_by_email}`}
          onClose={() => setSelected(null)}
        >
          <p className="muted small-text">
            Submitted {new Date(selected.submitted_at).toLocaleString()} · recording {selected.source_ref}
            {selected.duration_seconds != null ? ` · ${selected.duration_seconds.toFixed(1)}s` : ''}
          </p>
          <SubmissionDetailBody detail={selected} />
        </Modal>
      )}
    </>
  )
}
