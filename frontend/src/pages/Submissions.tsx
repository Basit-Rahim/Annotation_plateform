import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errorMessage, resolveAudioUrl } from '../api/client'
import type { Layer, SubmissionDetail, SubmissionRow, SubmissionStats, SubmissionWrongWord } from '../api/types'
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
  recited?: boolean
  speech_difficulty?: boolean
}

function formatPct(rate: number | null | undefined): string {
  if (rate == null || Number.isNaN(rate)) return '—'
  return `${(rate * 100).toFixed(1)}%`
}

function tokenizeUrdu(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

type DiffOp =
  | { type: 'equal'; passage: string; transcript: string }
  | { type: 'replace'; passage: string; transcript: string }
  | { type: 'insert'; transcript: string }
  | { type: 'delete'; passage: string }

/** Word-level alignment (Myers-style via LCS table) for passage vs annotator transcript. */
function alignWords(passageWords: string[], transcriptWords: string[]): DiffOp[] {
  const n = passageWords.length
  const m = transcriptWords.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (passageWords[i] === transcriptWords[j]) dp[i][j] = dp[i + 1][j + 1] + 1
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const ops: DiffOp[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (passageWords[i] === transcriptWords[j]) {
      ops.push({ type: 'equal', passage: passageWords[i], transcript: transcriptWords[j] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'delete', passage: passageWords[i] })
      i += 1
    } else {
      ops.push({ type: 'insert', transcript: transcriptWords[j] })
      j += 1
    }
  }
  while (i < n) {
    ops.push({ type: 'delete', passage: passageWords[i] })
    i += 1
  }
  while (j < m) {
    ops.push({ type: 'insert', transcript: transcriptWords[j] })
    j += 1
  }
  // Collapse adjacent delete+insert into replace for clearer reading
  const collapsed: DiffOp[] = []
  for (let k = 0; k < ops.length; k++) {
    const cur = ops[k]
    const next = ops[k + 1]
    if (cur.type === 'delete' && next?.type === 'insert') {
      collapsed.push({ type: 'replace', passage: cur.passage, transcript: next.transcript })
      k += 1
    } else if (cur.type === 'insert' && next?.type === 'delete') {
      collapsed.push({ type: 'replace', passage: next.passage, transcript: cur.transcript })
      k += 1
    } else {
      collapsed.push(cur)
    }
  }
  return collapsed
}

function DiffStats({ ops }: { ops: DiffOp[] }) {
  const equal = ops.filter((o) => o.type === 'equal').length
  const replace = ops.filter((o) => o.type === 'replace').length
  const insert = ops.filter((o) => o.type === 'insert').length
  const del = ops.filter((o) => o.type === 'delete').length
  return (
    <p className="muted small-text">
      Match {equal} · substituted {replace} · inserted {insert} · omitted {del}
    </p>
  )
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
    const transcript = payload.transcript_urdu?.trim() || ''
    const passage = detail.passage_urdu?.trim() || ''
    const ops = alignWords(tokenizeUrdu(passage), tokenizeUrdu(transcript))
    const m = detail.layer1_metrics
    return (
      <>
        {m && (
          <p className="muted small-text">
            WCPM {m.wcpm ?? '—'} · correct {formatPct(m.percent_correct)} · SC {m.self_correction_count ?? 0}
            {' · '}
            errors {m.error_word_count} · SUB {m.sub_count} · OMI {m.omi_count} · INS {m.ins_count} (not scored)
            {m.other_error_count ? ` · other ${m.other_error_count}` : ''} · {m.passage_word_count} passage words
          </p>
        )}
        <MarksLine payload={payload} />
        {detail.audio_url ? (
          <div style={{ marginBottom: '0.75rem' }}>
            <audio controls src={resolveAudioUrl(detail.audio_url)} style={{ width: '100%' }} />
          </div>
        ) : null}
        {detail.passage_title ? (
          <p className="muted small-text" style={{ marginTop: 0 }}>
            Passage {detail.passage_code}: {detail.passage_title}
          </p>
        ) : null}
        <DiffStats ops={ops} />
        <div className="compare-grid">
          <div className="panel" style={{ marginBottom: 0 }}>
            <div className="muted small-text" style={{ marginBottom: '0.5rem' }}>
              Passage (printed)
            </div>
            <div className="urdu compare-text" dir="rtl" lang="ur">
              {passage || '—'}
            </div>
          </div>
          <div className="panel" style={{ marginBottom: 0 }}>
            <div className="muted small-text" style={{ marginBottom: '0.5rem' }}>
              Annotator transcript
            </div>
            <div className="urdu compare-text" dir="rtl" lang="ur">
              {transcript || '—'}
            </div>
          </div>
        </div>
        <div className="panel" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
          <div className="muted small-text" style={{ marginBottom: '0.5rem' }}>
            Word-by-word difference
          </div>
          {!passage ? (
            <p className="muted">Passage text unavailable.</p>
          ) : !transcript ? (
            <p className="muted">Annotator submitted an empty transcript.</p>
          ) : (
            <div className="urdu diff-words" dir="rtl" lang="ur">
              {ops.map((op, idx) => {
                if (op.type === 'equal') {
                  return (
                    <span key={idx} className="diff-eq">
                      {op.transcript}{' '}
                    </span>
                  )
                }
                if (op.type === 'replace') {
                  return (
                    <span key={idx} className="diff-replace" title={`Passage: ${op.passage}`}>
                      <span className="diff-del">{op.passage}</span>
                      <span className="diff-arrow">→</span>
                      <span className="diff-ins">{op.transcript}</span>{' '}
                    </span>
                  )
                }
                if (op.type === 'insert') {
                  return (
                    <span key={idx} className="diff-ins" title="Inserted (not in passage)">
                      +{op.transcript}{' '}
                    </span>
                  )
                }
                return (
                  <span key={idx} className="diff-del" title="Omitted from transcript">
                    −{op.passage}{' '}
                  </span>
                )
              })}
            </div>
          )}
        </div>
      </>
    )
  }

  const payload = (detail.payload ?? {}) as Layer2Payload
  const words = payload.words ?? []
  const printed = Object.fromEntries((detail.tokens ?? []).map((t) => [t.word_index, t.printed_word]))
  const insertions = payload.insertions ?? []
  const m = detail.layer2_metrics

  return (
    <>
      {m && (
        <p className="muted small-text">
          WCPM {m.wcpm ?? '—'} · correct {formatPct(m.percent_correct)} · SC {m.self_correction_count ?? 0}
          {' · '}
          errors {m.error_word_count} · SUB {m.sub_count} · OMI {m.omi_count} · INS {m.ins_count} (not scored)
          {m.other_error_count ? ` · other ${m.other_error_count}` : ''} · {m.passage_word_count} passage words
        </p>
      )}
      <MarksLine payload={payload} />
      {(payload.recited || payload.speech_difficulty) && (
        <p className="muted small-text">
          Recording flags
          {payload.recited ? ' · RECITED (from memory)' : ''}
          {payload.speech_difficulty ? ' · SPEECH (speech difficulty)' : ''}
        </p>
      )}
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

function ErrorBars({
  sub,
  omi,
  ins,
  other,
}: {
  sub: number
  omi: number
  ins: number
  other: number
}) {
  const rows = [
    { code: 'SUB', label: 'Substitutions', count: sub },
    { code: 'OMI', label: 'Omissions (deletions)', count: omi },
    { code: 'INS', label: 'Insertions', count: ins },
    { code: 'OTHER', label: 'Other error tags', count: other },
  ]
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <div className="error-bars">
      {rows.map((r) => (
        <div key={r.code} className="error-bar-row">
          <div className="error-bar-label">
            <span>{r.label}</span>
            <span className="muted">{r.count}</span>
          </div>
          <div className="error-bar-track">
            <div className={`error-bar-fill tag-${r.code.toLowerCase()}`} style={{ width: `${(100 * r.count) / max}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function Submissions() {
  const [rows, setRows] = useState<SubmissionRow[]>([])
  const [stats, setStats] = useState<SubmissionStats | null>(null)
  const [filter, setFilter] = useState<'all' | Layer>('all')
  const [passageFilter, setPassageFilter] = useState('')
  const [gradeFilter, setGradeFilter] = useState('')
  const [annotatorFilter, setAnnotatorFilter] = useState('')
  const [wrongWordFilter, setWrongWordFilter] = useState<SubmissionWrongWord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<SubmissionDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const load = useCallback(async () => {
    const [list, s] = await Promise.all([api.submissions(), api.submissionStats()])
    setRows(list)
    setStats(s)
  }, [])

  useEffect(() => {
    load().catch((err) => setError(errorMessage(err)))
  }, [load])

  const passageOptions = stats?.passage_codes ?? []
  const gradeOptions = stats?.grades ?? []
  const annotatorOptions = stats?.annotators ?? []

  const visible = useMemo(() => {
    let list = rows
    if (filter !== 'all') list = list.filter((r) => r.layer === filter)
    if (passageFilter) list = list.filter((r) => r.passage_code === passageFilter)
    if (gradeFilter) list = list.filter((r) => String(r.grade ?? '') === gradeFilter)
    if (annotatorFilter) list = list.filter((r) => r.submitted_by_email === annotatorFilter)
    if (wrongWordFilter) {
      const ids = new Set(wrongWordFilter.task_ids)
      list = list.filter((r) => ids.has(r.id))
    }
    return list
  }, [rows, filter, passageFilter, gradeFilter, annotatorFilter, wrongWordFilter])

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

  const cards: [string, string][] = [
    ['Layer 1', String(stats?.layer_1_count ?? '…')],
    ['Layer 2', String(stats?.layer_2_count ?? '…')],
    ['Both layers', String(stats?.both_layers_count ?? '…')],
    ['Mean WER-like', formatPct(stats?.mean_word_error_rate)],
    ['Insertions', String(stats?.total_insertions ?? '…')],
  ]

  return (
    <>
      <h1>Submissions</h1>
      <p className="muted">
        Review annotator work and ORF error patterns (WER-like rate, SUB / OMI / INS), inspired by Urdu ASR
        benchmarking practice.
      </p>
      <Alert kind="error">{error}</Alert>

      <div className="stats" style={{ marginBottom: '1rem' }}>
        {cards.map(([label, n]) => (
          <div className="stat" key={label}>
            <div className="n">{n}</div>
            <div className="l">{label}</div>
          </div>
        ))}
      </div>

      {stats && (
        <div className="dashboard-grid" style={{ marginBottom: '1.25rem' }}>
          <div className="panel" style={{ marginBottom: 0 }}>
            <h2 style={{ marginTop: 0 }}>Error types</h2>
            <p className="muted small-text">
              Layer 2 analogues of substitutions, deletions (omissions), and insertions.
            </p>
            <ErrorBars sub={stats.sub_count} omi={stats.omi_count} ins={stats.ins_count} other={stats.other_error_count} />
          </div>
          <div className="panel" style={{ marginBottom: 0 }}>
            <h2 style={{ marginTop: 0 }}>Top wrong words</h2>
            <p className="muted small-text">Most frequent passage words marked as errors. Click to filter the list.</p>
            {stats.top_wrong_words.length === 0 ? (
              <p className="muted">No Layer 2 errors yet.</p>
            ) : (
              <div className="scroll-x"><table className="data compact">
                <thead>
                  <tr>
                    <th style={{ textAlign: 'right' }}>Word</th>
                    <th>Count</th>
                    <th>Top tag</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.top_wrong_words.map((w) => (
                    <tr
                      key={w.word}
                      className={wrongWordFilter?.word === w.word ? 'row-selected' : undefined}
                      style={{ cursor: 'pointer' }}
                      onClick={() =>
                        setWrongWordFilter((cur) => (cur?.word === w.word ? null : w))
                      }
                    >
                      <td className="urdu" dir="rtl" style={{ fontSize: '1.1rem', lineHeight: 1.8 }}>
                        {w.word}
                      </td>
                      <td>{w.count}</td>
                      <td className="muted small-text">{w.top_tag ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
            {wrongWordFilter && (
              <button type="button" className="small" style={{ marginTop: '0.5rem' }} onClick={() => setWrongWordFilter(null)}>
                Clear word filter ({wrongWordFilter.word})
              </button>
            )}
          </div>
        </div>
      )}

      <div className="row" style={{ marginBottom: '1rem' }}>
        <label className="field" style={{ width: '10rem' }}>
          Layer
          <select value={filter} onChange={(e) => setFilter(e.target.value as 'all' | Layer)}>
            <option value="all">All</option>
            <option value="layer_1">Layer 1</option>
            <option value="layer_2">Layer 2</option>
          </select>
        </label>
        <label className="field" style={{ width: '10rem' }}>
          Passage
          <select value={passageFilter} onChange={(e) => setPassageFilter(e.target.value)}>
            <option value="">All</option>
            {passageOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ width: '8rem' }}>
          Grade
          <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)}>
            <option value="">All</option>
            {gradeOptions.map((g) => (
              <option key={g} value={String(g)}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ minWidth: '14rem', flex: 1 }}>
          Annotator
          <select value={annotatorFilter} onChange={(e) => setAnnotatorFilter(e.target.value)}>
            <option value="">All</option>
            {annotatorOptions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <span className="muted small-text">{visible.length} submission(s)</span>
      </div>

      {!error && visible.length === 0 ? (
        <p className="muted">
          No submissions match these filters. When annotators submit Layer 1 or Layer 2 work, it will appear here.
        </p>
      ) : visible.length === 0 ? null : (
        <div className="scroll-x"><table className="data">
          <thead>
            <tr>
              <th>Submitted</th>
              <th>Annotator</th>
              <th>Layer</th>
              <th>Passage</th>
              <th>Grade</th>
              <th>WCPM</th>
              <th>WER-like</th>
              <th>Recording</th>
              <th>Transcript / summary</th>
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
                <td>{r.grade ?? '—'}</td>
                <td>{r.wcpm != null ? r.wcpm : '—'}</td>
                <td>
                  {r.word_error_rate != null ? (
                    <span title={`SUB ${r.sub_count ?? 0} · OMI ${r.omi_count ?? 0} · INS ${r.ins_count ?? 0}`}>
                      {formatPct(r.word_error_rate)}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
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
        </table></div>
      )}

      {selected && (
        <Modal
          title={`${LAYER_LABEL[selected.layer]} · ${selected.passage_code} · ${selected.submitted_by_email}`}
          onClose={() => setSelected(null)}
        >
          <p className="muted small-text">
            Submitted {new Date(selected.submitted_at).toLocaleString()} · recording {selected.source_ref}
            {selected.duration_seconds != null ? ` · ${selected.duration_seconds.toFixed(1)}s` : ''}
            {selected.grade != null ? ` · grade ${selected.grade}` : ''}
            {selected.wcpm != null ? ` · WCPM ${selected.wcpm}` : ''}
          </p>
          <SubmissionDetailBody detail={selected} />
          <div className="row" style={{ marginTop: '1rem' }}>
            <button type="button" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
