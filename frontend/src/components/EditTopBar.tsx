import { useNavigate } from 'react-router-dom'
import type { EditableTask } from '../api/types'
import { Alert } from './Alert'

interface Props {
  data: EditableTask
  title: string
  canSend: boolean
  busy: boolean
  hint?: string
  note: string
  onNote: (note: string) => void
  onSend: () => void
  onWithdraw: () => void
}

function when(iso: string): string {
  return new Date(iso).toLocaleString()
}

/** Top bar for editing submitted work: the change goes to an admin as an update request. */
export function EditTopBar({ data, title, canSend, busy, hint, note, onNote, onSend, onWithdraw }: Props) {
  const navigate = useNavigate()
  const { task, pending, last_reviewed: reviewed } = data
  const showReview = reviewed && (!pending || new Date(reviewed.updated_at) > new Date(pending.updated_at))
  return (
    <>
      <div className="topbar">
        <strong>{title}</strong>
        <span className="badge checked_out">Editing submitted work</span>
        <div className="meta">
          <span>
            Task <b title={task.id}>{task.id.slice(0, 8)}</b>
          </span>
          <span>
            Passage <b>{task.passage_code}</b>
          </span>
        </div>
        <div className="spacer" />
        {hint && <span className="muted small-text">{hint}</span>}
        <input
          className="edit-note"
          placeholder="Why are you changing it? (optional)"
          aria-label="Reason for the change"
          value={note}
          maxLength={2000}
          onChange={(e) => onNote(e.target.value)}
        />
        <button disabled={busy} onClick={() => navigate('/queue')}>
          Cancel
        </button>
        {pending && (
          <button className="danger" disabled={busy} onClick={onWithdraw}>
            Withdraw request
          </button>
        )}
        <button className="primary" disabled={!canSend || busy} onClick={onSend}>
          {pending ? 'Update request' : 'Send update request'}
        </button>
      </div>
      <Alert kind="info">
        {pending
          ? `You sent an update request on ${when(pending.updated_at)}; it is waiting for an admin. You are editing that request: sending again replaces it.`
          : 'Your submission stays as it is until an admin approves your update request.'}
      </Alert>
      {showReview && (
        <Alert kind={reviewed.status === 'approved' ? 'success' : 'error'}>
          Your last update request was {reviewed.status}
          {reviewed.reviewed_at ? ` on ${when(reviewed.reviewed_at)}` : ''}
          {reviewed.review_note ? `: “${reviewed.review_note}”` : '.'}
        </Alert>
      )}
    </>
  )
}
