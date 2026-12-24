import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, ApiError, errorMessage } from '../api/client'
import type { Layer, MyWorkItem, MyWorkOut, Task, UpdateRequestStatus } from '../api/types'
import { Alert } from '../components/Alert'
import { useAuth } from '../components/AuthProvider'

const LAYER_LABEL: Record<Layer, string> = { layer_1: 'Layer 1', layer_2: 'Layer 2' }

export function workspacePath(task: Task): string {
  return `/annotate/${task.layer === 'layer_1' ? 'layer-1' : 'layer-2'}/${task.id}`
}

export function editPath(item: MyWorkItem): string {
  return `/annotate/${item.layer === 'layer_1' ? 'layer-1' : 'layer-2'}/${item.id}/edit`
}

const REQUEST_LABEL: Record<UpdateRequestStatus, string> = {
  pending: 'Update waiting for admin',
  approved: 'Update approved',
  rejected: 'Update rejected',
  withdrawn: '',
}
const REQUEST_BADGE: Record<UpdateRequestStatus, string> = {
  pending: 'checked_out',
  approved: 'submitted',
  rejected: 'withdrawn',
  withdrawn: '',
}

export function AnnotatorQueue() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const flash = (location.state as { flash?: string } | null)?.flash
  const [current, setCurrent] = useState<Task | null>(null)
  const [work, setWork] = useState<MyWorkOut | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const cur = await api.currentTask()
      setCurrent(cur)
      try {
        setWork(await api.myWork())
      } catch {
        setWork(null)
      }
    } catch (err) {
      setMessage(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function takeNext(layer: Layer) {
    setBusy(true)
    setMessage(null)
    try {
      const task = await api.takeNext(layer)
      navigate(workspacePath(task))
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setMessage(`No ${LAYER_LABEL[layer]} tasks are available right now.`)
      else if (err instanceof ApiError && err.status === 409) {
        setMessage('You already have a task checked out.')
        await refresh()
      } else setMessage(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p className="muted">Loading…</p>

  const counts = work?.counts
  const remaining = work?.remaining ?? []
  const submitted = work?.submitted ?? []

  return (
    <>
      <h1>My queue</h1>
      <Alert kind="success">{flash}</Alert>
      <Alert kind="info">{message}</Alert>

      {counts && (
        <div className="panel" style={{ marginBottom: '1rem' }}>
          <h2 style={{ marginTop: 0 }}>Your progress</h2>
          <p style={{ marginBottom: 0, fontSize: '1.1rem' }}>
            <strong>{counts.remaining}</strong> left
            {' · '}
            <strong>{counts.in_progress}</strong> in progress
            {' · '}
            <strong>{counts.submitted}</strong> submitted
            {' · '}
            <span className="muted">{counts.total} total assigned/done</span>
          </p>
        </div>
      )}

      {current ? (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Your current task</h2>
          <p>
            {LAYER_LABEL[current.layer]} · passage <b>{current.passage_code}</b> · task{' '}
            <code title={current.id}>{current.id.slice(0, 8)}</code>
          </p>
          <p className="muted small-text">
            Checked out {current.checked_out_at && new Date(current.checked_out_at).toLocaleString()} · lease expires{' '}
            {current.lease_expires_at && new Date(current.lease_expires_at).toLocaleTimeString()}. Finish it (submit or
            release) before taking another.
          </p>
          <button className="primary big" onClick={() => navigate(workspacePath(current))}>
            Open
          </button>
        </div>
      ) : (
        <div className="panel">
          <p>You have no task checked out. Take the next available recording assigned to you:</p>
          <div className="row">
            <button className="primary big" disabled={busy || !user?.can_layer_1} onClick={() => takeNext('layer_1')}>
              Take next Layer 1
            </button>
            <button className="primary big" disabled={busy || !user?.can_layer_2} onClick={() => takeNext('layer_2')}>
              Take next Layer 2
            </button>
          </div>
          <p className="muted small-text">
            Each task is reserved for you for 120 minutes once checked out. Finish it (submit or release) before taking
            another.
          </p>
        </div>
      )}

      <h2>Still to do ({remaining.length})</h2>
      {remaining.length === 0 ? (
        <p className="muted">No remaining recordings assigned to you.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th>Status</th>
              <th>Layer</th>
              <th>Passage</th>
              <th>Recording</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
            {remaining.map((t) => (
              <tr key={t.id}>
                <td>{t.status === 'checked_out' || t.status === 'in_progress' ? 'In progress' : 'Left'}</td>
                <td>{LAYER_LABEL[t.layer]}</td>
                <td>{t.passage_code}</td>
                <td title={t.recording_id}>{t.source_ref}</td>
                <td>{t.duration_seconds != null ? `${t.duration_seconds.toFixed(1)}s` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 style={{ marginTop: '1.5rem' }}>Submitted ({submitted.length})</h2>
      {submitted.length === 0 ? (
        <p className="muted">You have not submitted any recordings yet.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th>Submitted</th>
              <th>Layer</th>
              <th>Passage</th>
              <th>Recording</th>
              <th>What you submitted</th>
              <th>Changes</th>
            </tr>
          </thead>
          <tbody>
            {submitted.map((t) => (
              <tr key={t.id}>
                <td>{t.submitted_at ? new Date(t.submitted_at).toLocaleString() : '—'}</td>
                <td>{LAYER_LABEL[t.layer]}</td>
                <td>{t.passage_code}</td>
                <td title={t.recording_id}>{t.source_ref}</td>
                <td className={t.layer === 'layer_1' ? 'urdu' : undefined} dir={t.layer === 'layer_1' ? 'rtl' : undefined}>
                  {t.summary ?? '—'}
                </td>
                <td>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    {t.update_request_status && REQUEST_LABEL[t.update_request_status] && (
                      <span
                        className={`badge ${REQUEST_BADGE[t.update_request_status]}`}
                        title={t.update_request_review_note ?? undefined}
                      >
                        {REQUEST_LABEL[t.update_request_status]}
                      </span>
                    )}
                    <button className="small" onClick={() => navigate(editPath(t))}>
                      {t.update_request_status === 'pending' ? 'Edit request' : 'Edit'}
                    </button>
                  </div>
                  {t.update_request_status === 'rejected' && t.update_request_review_note && (
                    <div className="muted small-text">Admin: {t.update_request_review_note}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
