import { useEffect, useState, type ChangeEvent, type CompositionEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage, resolveAudioUrl } from '../api/client'
import { marksComplete, marksPayload, type Layer1Payload, type MarkKey, type Marks } from '../api/types'
import { Alert } from '../components/Alert'
import { EditTopBar } from '../components/EditTopBar'
import { TaskTopBar } from '../components/TaskTopBar'
import { isComposing, useUrduCaret } from '../components/useUrduCaret'
import { saveStateText, useTaskDraft } from '../components/useTaskDraft'
import { useEditTask } from '../components/useEditTask'
import { useWorkspaceTask } from '../components/useWorkspaceTask'
import { Waveform } from '../components/Waveform'
import { canonicalizeUrdu, urduFieldProps } from '../urduKeyboard'

const TOKENS = ['[unintelligible]', '[non-target speech]', '[code-switch]']
const NO_MARKS: Marks = { first: null, last: null, boundary: null }

interface Draft {
  transcript: string
  marks: Marks
}

/** `edit`: change already-submitted work and send it to an admin as an update request. */
export function Layer1({ edit = false }: { edit?: boolean }) {
  const { taskId } = useParams()
  const navigate = useNavigate()
  const workspace = useWorkspaceTask(taskId, 'layer_1', !edit)
  const [transcript, setTranscript] = useState('')
  const [marks, setMarks] = useState<Marks>(NO_MARKS)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const urdu = useUrduCaret<HTMLTextAreaElement>(transcript)
  const editing = useEditTask(edit ? taskId : undefined, 'layer_1', (payload) => {
    const p = payload as Layer1Payload
    setTranscript(p.transcript_urdu)
    setMarks({ first: p.first_word_mark_seconds, last: p.last_word_mark_seconds, boundary: p.boundary_60s_mark_seconds })
  })
  const task = edit ? editing.task : workspace.task
  const lost = edit ? null : workspace.lost
  const loading = edit ? editing.loading : workspace.loading

  // Keyed on the id, not the task object: lease polling replaces the object
  // and must not re-restore a stale draft over what the annotator is typing.
  // No autosave while editing submitted work: drafts belong to a live checkout.
  const draft = useTaskDraft<Draft>(
    edit ? undefined : task?.id,
    { transcript, marks },
    (saved) => {
      setTranscript(canonicalizeUrdu(saved.transcript ?? ''))
      setMarks({ ...NO_MARKS, ...saved.marks })
    },
    !lost && !edit,
  )

  useEffect(() => {
    if (editing.data?.pending) setNote(editing.data.pending.note ?? '')
  }, [editing.data])

  function setMark(key: MarkKey, seconds: number) {
    setMarks((m) => ({ ...m, [key]: seconds }))
  }

  function insertToken(token: string) {
    const el = urdu.ref.current
    if (!el) return
    const start = el.selectionStart ?? transcript.length
    const end = el.selectionEnd ?? start
    const before = transcript.slice(0, start)
    const after = transcript.slice(end)
    const insert = (before && !/\s$/.test(before) ? ' ' : '') + token + (after && !/^\s/.test(after) ? ' ' : '')
    const raw = before + insert + after
    const caret = start + insert.length
    setTranscript(urdu.setCanonical(raw, { start: caret, end: caret, focus: true }))
  }

  function onTranscriptChange(e: ChangeEvent<HTMLTextAreaElement>) {
    if (isComposing(e.nativeEvent)) {
      setTranscript(e.target.value)
      return
    }
    const start = e.target.selectionStart ?? e.target.value.length
    const end = e.target.selectionEnd ?? start
    setTranscript(urdu.setCanonical(e.target.value, { start, end }, e.target))
  }

  function onTranscriptCompositionEnd(e: CompositionEvent<HTMLTextAreaElement>) {
    const start = e.currentTarget.selectionStart ?? e.currentTarget.value.length
    const end = e.currentTarget.selectionEnd ?? start
    setTranscript(urdu.setCanonical(e.currentTarget.value, { start, end }, e.currentTarget))
  }

  async function release() {
    if (!task || !window.confirm('Release this task? Your draft will be discarded.')) return
    setBusy(true)
    try {
      await api.release(task.id)
      draft.discard()
      navigate('/queue', { state: { flash: 'Task released back to the pool.' } })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function submit() {
    if (!task) return
    setBusy(true)
    setError(null)
    try {
      await api.submit(task.id, 'layer_1', body())
      draft.discard()
      navigate('/queue', { state: { flash: 'Layer 1 transcript submitted. Thank you!' } })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  function body() {
    // Same clean-up as a normal submit, so a request is stored the way a submission would be.
    return { transcript_urdu: canonicalizeUrdu(transcript), ...marksPayload(marks) }
  }

  async function sendUpdate() {
    if (!task) return
    setBusy(true)
    setError(null)
    try {
      await api.sendUpdateRequest(task.id, body(), note.trim() || null)
      navigate('/queue', { state: { flash: 'Update request sent. An admin will review your changes.' } })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function withdrawUpdate() {
    if (!task || !window.confirm('Withdraw your update request? Your submission stays as it is.')) return
    setBusy(true)
    try {
      await api.withdrawUpdateRequest(task.id)
      navigate('/queue', { state: { flash: 'Update request withdrawn.' } })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  if (loading || (task && !edit && !draft.restored)) return <p className="muted">Loading task…</p>
  if (!task) {
    return (
      <>
        <Alert kind="error">{edit ? editing.error : lost}</Alert>
        <Link to="/queue">Back to my queue</Link>
      </>
    )
  }

  const canSubmit = !lost && marksComplete(marks) && transcript.trim().length > 0
  const hint = !marksComplete(marks) ? 'Set all three marks' : !transcript.trim() ? 'Transcript is empty' : undefined

  return (
    <>
      <div className="workspace-head">
        {edit && editing.data ? (
          <EditTopBar
            data={editing.data}
            title="Layer 1 · Verbatim transcript"
            canSend={canSubmit}
            busy={busy}
            hint={hint}
            note={note}
            onNote={setNote}
            onSend={sendUpdate}
            onWithdraw={withdrawUpdate}
          />
        ) : (
          <TaskTopBar
            task={task}
            title="Layer 1 · Verbatim transcript"
            canSubmit={canSubmit}
            busy={busy}
            hint={hint}
            onRelease={release}
            onSubmit={submit}
            saveState={draft.state}
          />
        )}
        <Alert kind="error">{lost && <>{lost} <Link to="/queue">Back to my queue</Link></>}</Alert>
        <Alert kind="error">{error}</Alert>
        <div className="panel">
          <Waveform url={resolveAudioUrl(task.audio_url)} marks={marks} onMarkChange={setMark} />
        </div>
      </div>
      <div className="panel">
        <div className="transcript-head">
          <strong>Transcript</strong>
          <span className="muted small-text">Type exactly what the child said, including mispronunciations.</span>
          <div className="token-buttons">
            {TOKENS.map((t) => (
              <button key={t} type="button" onClick={() => insertToken(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <textarea
          ref={urdu.ref}
          className="transcript"
          {...urduFieldProps}
          aria-label="Transcript"
          value={transcript}
          onChange={onTranscriptChange}
          onCompositionEnd={onTranscriptCompositionEnd}
        />
        {!edit && <div className="muted small-text">{saveStateText(draft.state)}</div>}
      </div>
    </>
  )
}
