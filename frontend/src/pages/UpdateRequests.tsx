import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage, resolveAudioUrl } from '../api/client'
import type {
  Layer,
  Layer1Payload,
  Layer2Payload,
  UpdateRequestDetail,
  UpdateRequestRow,
  UpdateRequestStatus,
} from '../api/types'
import { Alert } from '../components/Alert'
import { UPDATE_REQUESTS_CHANGED } from '../components/Layout'
import { Modal } from '../components/Modal'

const LAYER_LABEL: Record<Layer, string> = { layer_1: 'Layer 1', layer_2: 'Layer 2' }
type Filter = Exclude<UpdateRequestStatus, 'withdrawn'> | 'all'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'pending', label: 'Waiting' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
]
const STATUS_BADGE: Record<UpdateRequestStatus, string> = {
  pending: 'checked_out',
  approved: 'submitted',
  rejected: 'withdrawn',
  withdrawn: '',
}

const MARKS = [
  ['first_word_mark_seconds', 'First word'],
  ['last_word_mark_seconds', 'Last word'],
  ['boundary_60s_mark_seconds', '60s boundary'],
] as const

type DiffPart = { text: string; kind: 'same' | 'add' | 'del' }

/** Word-level diff (longest common subsequence) between two transcripts. */
function diffWords(before: string, after: string): DiffPart[] {
  const a = before.split(/\s+/).filter(Boolean)
  const b = after.split(/\s+/).filter(Boolean)
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const out: DiffPart[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ text: a[i++], kind: 'same' })
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ text: a[i++], kind: 'del' })
    else out.push({ text: b[j++], kind: 'add' })
  }
  while (i < a.length) out.push({ text: a[i++], kind: 'del' })
  while (j < b.length) out.push({ text: b[j++], kind: 'add' })
  return out
}

function seconds(v: number | null | undefined): string {
  return v == null ? '—' : `${Number(v).toFixed(3)}s`
}

function MarksTable({ current, proposed }: { current: Layer1Payload | Layer2Payload; proposed: Layer1Payload | Layer2Payload }) {
  return (
    <table className="data compact">
      <thead>
        <tr>
          <th>Mark</th>
          <th>Submitted</th>
          <th>Proposed</th>
        </tr>
      </thead>
      <tbody>
        {MARKS.map(([key, label]) => {
          const changed = Number(current[key]) !== Number(proposed[key])
          return (
            <tr key={key} className={changed ? 'diff-changed' : undefined}>
              <td>{label}</td>
              <td>{seconds(current[key])}</td>
              <td>{seconds(proposed[key])}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Layer1Diff({ current, proposed }: { current: Layer1Payload; proposed: Layer1Payload }) {
  const parts = diffWords(current.transcript_urdu, proposed.transcript_urdu)
  const changed = parts.some((p) => p.kind !== 'same')
  return (
    <>
      <h3>Transcript {changed ? '' : <span className="muted small-text">(unchanged)</span>}</h3>
      <div className="panel urdu diff-text" dir="rtl" lang="ur">
        {parts.map((p, i) => (
          <span key={i} className={p.kind === 'same' ? undefined : `diff-${p.kind}`}>
            {p.text}{' '}
          </span>
        ))}
      </div>
      <p className="muted small-text">
        <span className="diff-del">struck out</span> = removed, <span className="diff-add">highlighted</span> = added.
      </p>
    </>
  )
}

function tagText(w: { is_error: boolean; error_tag: string | null } | undefined): string {
  if (!w) return '—'
  if (w.error_tag) return `${w.error_tag}${w.is_error ? '' : ' (not an error)'}`
  return w.is_error ? 'Error' : 'Correct'
}

function Layer2Diff({ detail, current, proposed }: { detail: UpdateRequestDetail; current: Layer2Payload; proposed: Layer2Payload }) {
  const printed = new Map((detail.task.tokens ?? []).map((t) => [t.word_index, t.printed_word]))
  const before = new Map(current.words.map((w) => [w.word_index, w]))
  const changedWords = proposed.words.filter((w) => {
    const b = before.get(w.word_index)
    return !b || b.is_error !== w.is_error || (b.error_tag ?? null) !== (w.error_tag ?? null)
  })
  const insText = (p: Layer2Payload) =>
    [...p.insertions]
      .sort((a, b) => a.after_word_index - b.after_word_index || a.position_within_slot - b.position_within_slot)
      .map((i) => `after #${i.after_word_index}: ${i.inserted_text}`)
  const insBefore = insText(current)
  const insAfter = insText(proposed)
  const flags = [
    ['recited', 'RECITED'],
    ['speech_difficulty', 'SPEECH'],
  ] as const

  return (
    <>
      <h3>Whole-recording flags</h3>
      <table className="data compact">
        <tbody>
          {flags.map(([key, label]) => (
            <tr key={key} className={current[key] !== proposed[key] ? 'diff-changed' : undefined}>
              <td>{label}</td>
              <td>{current[key] ? 'Yes' : 'No'}</td>
              <td>{proposed[key] ? 'Yes' : 'No'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Changed words ({changedWords.length})</h3>
      {changedWords.length === 0 ? (
        <p className="muted">No word judgements changed.</p>
      ) : (
        <table className="data compact">
          <thead>
            <tr>
              <th>#</th>
              <th>Word</th>
              <th>Submitted</th>
              <th>Proposed</th>
            </tr>
          </thead>
          <tbody>
            {changedWords.map((w) => (
              <tr key={w.word_index}>
                <td>{w.word_index}</td>
                <td className="urdu" dir="rtl">
                  {printed.get(w.word_index) ?? '—'}
                </td>
                <td>{tagText(before.get(w.word_index))}</td>
                <td>
                  <b>{tagText(w)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>Insertions</h3>
      {JSON.stringify(insBefore) === JSON.stringify(insAfter) ? (
        <p className="muted">Unchanged ({insAfter.length}).</p>
      ) : (
        <table className="data compact">
          <thead>
            <tr>
              <th>Submitted</th>
              <th>Proposed</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="urdu">{insBefore.length ? insBefore.map((t) => <div key={t}>{t}</div>) : '—'}</td>
              <td className="urdu">{insAfter.length ? insAfter.map((t) => <div key={t}>{t}</div>) : '—'}</td>
            </tr>
          </tbody>
        </table>
      )}
    </>
  )
}

export function UpdateRequests() {
  const [filter, setFilter] = useState<Filter>('pending')
  const [rows, setRows] = useState<UpdateRequestRow[] | null>(null)
  const [selected, setSelected] = useState<UpdateRequestDetail | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await api.updateRequests(filter))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [filter])

  useEffect(() => {
    setRows(null)
    void load()
  }, [load])

  async function open(id: string) {
    setError(null)
    setReviewNote('')
    try {
      setSelected(await api.getUpdateRequest(id))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function decide(approve: boolean) {
    if (!selected) return
    setBusy(true)
    setError(null)
    try {
      const note = reviewNote.trim() || null
      if (approve) await api.approveUpdateRequest(selected.id, note)
      else await api.rejectUpdateRequest(selected.id, note)
      setFlash(
        approve
          ? `Approved: the ${LAYER_LABEL[selected.layer]} submission for ${selected.source_ref} now has the proposed changes.`
          : `Rejected: the submission for ${selected.source_ref} is unchanged.`,
      )
      setSelected(null)
      window.dispatchEvent(new Event(UPDATE_REQUESTS_CHANGED))
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>Update requests</h1>
      <p className="muted">
        Annotators can edit work they already submitted. Their changes only take effect when you approve them here.
      </p>
      <Alert kind="success">{flash}</Alert>
      <Alert kind="error">{!selected && error}</Alert>

      <div className="row" style={{ marginBottom: '1rem' }}>
        {FILTERS.map((f) => (
          <button key={f.key} className={filter === f.key ? 'primary' : undefined} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>

      {rows === null ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">{filter === 'pending' ? 'No update requests are waiting for review.' : 'Nothing here.'}</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th>Sent</th>
              <th>Status</th>
              <th>Annotator</th>
              <th>Layer</th>
              <th>Passage</th>
              <th>Recording</th>
              <th>Reason</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.updated_at).toLocaleString()}</td>
                <td>
                  <span className={`badge ${STATUS_BADGE[r.status]}`}>{r.status}</span>
                  {r.reviewed_by_email && <div className="muted small-text">by {r.reviewed_by_email}</div>}
                </td>
                <td>{r.requested_by_email}</td>
                <td>{LAYER_LABEL[r.layer]}</td>
                <td>{r.passage_code}</td>
                <td title={r.recording_id}>{r.source_ref}</td>
                <td>{r.note ?? <span className="muted">—</span>}</td>
                <td>
                  <button className="small" onClick={() => void open(r.id)}>
                    {r.status === 'pending' ? 'Review' : 'View'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected && (
        <Modal
          title={`${LAYER_LABEL[selected.layer]} · ${selected.passage_code} · ${selected.requested_by_email}`}
          onClose={() => setSelected(null)}
        >
          <p className="muted small-text">
            Sent {new Date(selected.updated_at).toLocaleString()} · recording {selected.source_ref} · task{' '}
            <code title={selected.task_id}>{selected.task_id.slice(0, 8)}</code>
          </p>
          <Alert kind="error">{error}</Alert>
          {selected.note && (
            <p>
              <b>Annotator’s reason:</b> {selected.note}
            </p>
          )}
          {selected.status !== 'pending' && (
            <Alert kind={selected.status === 'approved' ? 'success' : 'info'}>
              {selected.status === 'approved' ? 'Approved' : 'Rejected'}
              {selected.reviewed_by_email ? ` by ${selected.reviewed_by_email}` : ''}
              {selected.reviewed_at ? ` on ${new Date(selected.reviewed_at).toLocaleString()}` : ''}
              {selected.review_note ? `: “${selected.review_note}”` : ''}
              {selected.status === 'approved' && ' — the submitted column below already shows the approved version.'}
            </Alert>
          )}
          <audio controls src={resolveAudioUrl(selected.task.audio_url)} style={{ width: '100%' }} />

          <h3>Timing marks</h3>
          <MarksTable current={selected.current} proposed={selected.proposed} />

          {selected.layer === 'layer_1' ? (
            <Layer1Diff current={selected.current as Layer1Payload} proposed={selected.proposed as Layer1Payload} />
          ) : (
            <Layer2Diff
              detail={selected}
              current={selected.current as Layer2Payload}
              proposed={selected.proposed as Layer2Payload}
            />
          )}

          {selected.status === 'pending' && (
            <>
              <h3>Your decision</h3>
              <textarea
                className="review-note"
                placeholder="Note to the annotator (optional)"
                value={reviewNote}
                maxLength={2000}
                onChange={(e) => setReviewNote(e.target.value)}
              />
            </>
          )}
          <div className="row" style={{ marginTop: '1rem' }}>
            {selected.status === 'pending' && (
              <>
                <button className="primary" disabled={busy} onClick={() => void decide(true)}>
                  Approve changes
                </button>
                <button className="danger" disabled={busy} onClick={() => void decide(false)}>
                  Reject
                </button>
              </>
            )}
            <div className="spacer" />
            <button type="button" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
