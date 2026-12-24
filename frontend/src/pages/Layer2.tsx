import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage, resolveAudioUrl } from '../api/client'
import {
  DEFAULT_ERROR_TAGS,
  marksComplete,
  marksPayload,
  type ErrorTag,
  type MarkKey,
  type Marks,
} from '../api/types'
import { Alert } from '../components/Alert'
import { DEFAULT_OK, PassageGrid, type Judgement } from '../components/PassageGrid'
import { TaskTopBar } from '../components/TaskTopBar'
import { useTaskDraft } from '../components/useTaskDraft'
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


export function Layer2() {
  const { taskId } = useParams()
  const navigate = useNavigate()
  const { task, loading, lost, setTask } = useWorkspaceTask(taskId, 'layer_2')
  const [marks, setMarks] = useState<Marks>(NO_MARKS)
  const [judgements, setJudgements] = useState<Record<number, Judgement>>({})
  const [insertions, setInsertions] = useState<Record<number, string[]>>({})
  const [recited, setRecited] = useState(false)
  const [speechDifficulty, setSpeechDifficulty] = useState(false)
  const [tags, setTags] = useState<ErrorTag[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const waveRef = useRef<WaveformHandle>(null)
  const autoBoundaryDone = useRef(false)

  useEffect(() => {
    api
      .errorTags()
      .then(setTags)
      .catch(() => setTags(DEFAULT_ERROR_TAGS))
  }, [])

  const draft = useTaskDraft<Draft>(
    task?.id,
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
    !lost,
  )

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
    if (!task?.id || lost) return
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
  }, [task?.id, lost, setTask])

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

  async function submit() {
    if (!task?.tokens) return
    setBusy(true)
    setError(null)
    const body = {
      ...marksPayload(marks),
      words: task.tokens.map((t) => {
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
    try {
      await api.submit(task.id, 'layer_2', body)
      draft.discard()
      navigate('/queue', { state: { flash: 'Layer 2 scoring submitted. Thank you!' } })
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  if (loading || !tags || (task && !draft.restored)) return <p className="muted">Loading task…</p>
  if (!task?.tokens) {
    return (
      <>
        <Alert kind="error">{lost ?? 'This task has no passage words.'}</Alert>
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
