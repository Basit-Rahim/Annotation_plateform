import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage, resolveAudioUrl } from '../api/client'
import {
  DEFAULT_ERROR_TAGS,
  marksComplete,
  marksPayload,
  type ErrorTag,
  type Layer2Payload,
  type MarkKey,
  type Marks,
} from '../api/types'
import { Alert } from '../components/Alert'
import { EditTopBar } from '../components/EditTopBar'
import { DEFAULT_OK, PassageGrid, type Judgement } from '../components/PassageGrid'
import { TaskTopBar } from '../components/TaskTopBar'
import { useTaskDraft } from '../components/useTaskDraft'
import { useEditTask } from '../components/useEditTask'
import { useWorkspaceTask } from '../components/useWorkspaceTask'
import { Waveform, type WaveformHandle } from '../components/Waveform'
import { canonicalizeUrdu } from '../urduKeyboard'

const NO_MARKS: Marks = { first: null, last: null, boundary: null }

interface Draft {
  marks: Marks
  judgements: Record<number, Judgement>
  insertions: Record<number, string[]>
  recited: boolean
  speechDifficulty: boolean
}

/** Workspace state from a submit-shaped payload (a submission or an update request). */
function fromPayload(p: Layer2Payload) {
  const judgements: Record<number, Judgement> = {}
  for (const w of p.words) judgements[w.word_index] = { is_error: w.is_error, error_tag: w.error_tag }
  const insertions: Record<number, string[]> = {}
  for (const i of [...p.insertions].sort((a, b) => a.position_within_slot - b.position_within_slot)) {
    ;(insertions[i.after_word_index] ??= []).push(i.inserted_text)
  }
  return {
    marks: { first: p.first_word_mark_seconds, last: p.last_word_mark_seconds, boundary: p.boundary_60s_mark_seconds },
    judgements,
    insertions,
  }
}

/** `edit`: change already-submitted work and send it to an admin as an update request. */
export function Layer2({ edit = false }: { edit?: boolean }) {
  const { taskId } = useParams()
  const navigate = useNavigate()
  const workspace = useWorkspaceTask(taskId, 'layer_2', !edit)
  const { setTask } = workspace
  const [marks, setMarks] = useState<Marks>(NO_MARKS)
  const [judgements, setJudgements] = useState<Record<number, Judgement>>({})
  const [insertions, setInsertions] = useState<Record<number, string[]>>({})
  const [recited, setRecited] = useState(false)
  const [speechDifficulty, setSpeechDifficulty] = useState(false)
  const [tags, setTags] = useState<ErrorTag[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const editing = useEditTask(edit ? taskId : undefined, 'layer_2', (payload) => {
    const p = payload as Layer2Payload
    const state = fromPayload(p)
    setMarks(state.marks)
    setJudgements(state.judgements)
    setInsertions(state.insertions)
    setRecited(p.recited)
    setSpeechDifficulty(p.speech_difficulty)
  })
  const task = edit ? editing.task : workspace.task
  const lost = edit ? null : workspace.lost
  const loading = edit ? editing.loading : workspace.loading
  const waveRef = useRef<WaveformHandle>(null)
  const autoBoundaryDone = useRef(false)

  useEffect(() => {
    api
      .errorTags()
      .then(setTags)
      .catch(() => setTags(DEFAULT_ERROR_TAGS))
  }, [])

  // No autosave while editing submitted work: drafts belong to a live checkout.
  const draft = useTaskDraft<Draft>(
    edit ? undefined : task?.id,
    { marks, judgements, insertions, recited, speechDifficulty },
    (saved) => {
      setMarks({ ...NO_MARKS, ...saved.marks })
      setJudgements(saved.judgements ?? {})
      const folded: Record<number, string[]> = {}
      for (const [slot, words] of Object.entries(saved.insertions ?? {})) {
        folded[Number(slot)] = words.map((word) => canonicalizeUrdu(word))
      }
      setInsertions(folded)
      setRecited(Boolean(saved.recited))
      setSpeechDifficulty(Boolean(saved.speechDifficulty))
    },
    !lost && !edit,
  )

  useEffect(() => {
    if (editing.data?.pending) setNote(editing.data.pending.note ?? '')
  }, [editing.data])

  // Auto-set 60s boundary one minute after first-word mark.
  useEffect(() => {
    if (marks.first == null) {
      autoBoundaryDone.current = false
      return
    }
    if (marks.boundary != null || autoBoundaryDone.current) return
    autoBoundaryDone.current = true
    setMarks((m) => ({ ...m, boundary: Math.round((m.first! + 60) * 1000) / 1000 }))
  }, [marks.first, marks.boundary])

  // Heartbeat every 60s while working so lease does not hit 0 while listening.
  useEffect(() => {
    if (!task?.id || lost || edit) return
    const tick = () => {
      void api.heartbeat(task.id).then((r) => {
        if (r.lease_expires_at && setTask) {
          setTask((t) => (t ? { ...t, lease_expires_at: r.lease_expires_at } : t))
        }
      }).catch(() => undefined)
    }
    tick()
    const id = window.setInterval(tick, 60_000)
    return () => window.clearInterval(id)
  }, [task?.id, lost, edit, setTask])

  const tokenCount = task?.tokens?.length ?? 0

  function setMark(key: MarkKey, seconds: number) {
    setMarks((m) => ({ ...m, [key]: seconds }))
  }

  // Space = play/pause (does not seek)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.code === 'Space') {
        e.preventDefault()
        waveRef.current?.playPause()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function release() {
    if (!task || !window.confirm('Release this task? Your saved judgements will be discarded.')) return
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

  function buildBody() {
    return {
      ...marksPayload(marks),
      words: (task?.tokens ?? []).map((t) => {
        const j = judgements[t.word_index] ?? DEFAULT_OK
        return {
          word_index: t.word_index,
          is_error: j.is_error === true,
          error_tag: j.error_tag,
        }
      }),
      insertions: Object.entries(insertions).flatMap(([slot, words]) =>
        words.map((w, i) => ({
          after_word_index: Number(slot),
          inserted_text: canonicalizeUrdu(w),
          position_within_slot: i + 1,
        })),
      ),
      recited,
      speech_difficulty: speechDifficulty,
    }
  }

  async function submit() {
    if (!task?.tokens) return
    setBusy(true)
    setError(null)
    try {
      await api.submit(task.id, 'layer_2', buildBody())
      draft.discard()
      navigate('/queue', { state: { flash: 'Layer 2 scoring submitted. Thank you!' } })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  async function sendUpdate() {
    if (!task?.tokens) return
    setBusy(true)
    setError(null)
    try {
      await api.sendUpdateRequest(task.id, buildBody(), note.trim() || null)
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

  if (loading || !tags || (task && !edit && !draft.restored)) return <p className="muted">Loading task…</p>
  if (!task?.tokens) {
    return (
      <>
        <Alert kind="error">{(edit ? editing.error : lost) ?? 'This task has no passage words.'}</Alert>
        <Link to="/queue">Back to my queue</Link>
      </>
    )
  }

  const tagged = task.tokens.filter((t) => Boolean(judgements[t.word_index]?.error_tag)).length
  const total = tokenCount
  const canSubmit = !lost && marksComplete(marks)
  const hint = !marksComplete(marks)
    ? `Set all three marks · ${tagged}/${total} words tagged`
    : `${tagged}/${total} words tagged (rest correct)`

  return (
    <>
      <div className="workspace-head">
        {edit && editing.data ? (
          <EditTopBar
            data={editing.data}
            title="Layer 2 · Word-by-word scoring"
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
            title="Layer 2 · Word-by-word scoring"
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
          <Waveform
            ref={waveRef}
            url={resolveAudioUrl(task.audio_url)}
            marks={marks}
            onMarkChange={setMark}
          />
        </div>
      </div>
      <div className="panel">
        <div className="recording-flags">
          <h3 className="tag-group-title" style={{ marginTop: 0 }}>
            Whole recording / پوری ریکارڈنگ
          </h3>
          <label className="recording-flag">
            <input type="checkbox" checked={recited} onChange={(e) => setRecited(e.target.checked)} />
            <span>
              <strong>RECITED</strong> — Child seemed to recite from memory / یادداشت سے سنایا
            </span>
          </label>
          <label className="recording-flag">
            <input
              type="checkbox"
              checked={speechDifficulty}
              onChange={(e) => setSpeechDifficulty(e.target.checked)}
            />
            <span>
              <strong>SPEECH</strong> — Child has a speech difficulty / بولنے میں مشکل (e.g. stammer)
            </span>
          </label>
        </div>
        <PassageGrid
          tokens={task.tokens}
          tags={tags}
          judgements={judgements}
          insertions={insertions}
          onJudgements={(updates) => setJudgements((all) => ({ ...all, ...updates }))}
          onInsertions={(slot, words) => setInsertions((all) => ({ ...all, [slot]: words }))}
        />
      </div>
    </>
  )
}
