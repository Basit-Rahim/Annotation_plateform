import { Fragment, useMemo, type ChangeEvent } from 'react'
import type { ErrorTag, Token } from '../api/types'
import { InsertionSlot } from './InsertionSlot'

export interface Judgement {
  is_error: boolean | null
  error_tag: string | null
}

export const DEFAULT_OK: Judgement = { is_error: false, error_tag: null }

export function isJudged(j: Judgement | undefined): boolean {
  if (!j || j.is_error === null) return true
  return j.is_error ? j.error_tag !== null : true
}

export function judgementFromTag(tag: string | null, byCode: Record<string, ErrorTag>): Judgement {
  if (!tag) return { ...DEFAULT_OK }
  return { error_tag: tag, is_error: byCode[tag]?.countsAsError === true }
}

const TAG_HELP: Record<string, string> = {
  SUB: 'Said a different real word (incl. English/Punjabi or wrong ending).',
  MIS: 'Not a real word, or wrong sounds (zer/zabar/pesh, mixed dots).',
  OMI: 'Left the word out.',
  TOLD: 'Stuck ≥3s or teacher said the word.',
  PAR: 'Started the word but never finished it.',
  WB: 'Joined or broke words.',
  TRN: 'Words in the wrong order.',
  UNI: 'Recording clear but child mumbles.',
  SC: 'Fixed their own mistake within ~3s (counts correct).',
  REP: 'Said a word or phrase twice.',
  HES: 'Short pause under 3 seconds.',
  SND: 'Spelled letters first, then the right word.',
  ACC: 'Right word in a regional accent.',
  AUD: 'Noise / talk-over — left out of score.',
  UNSURE: 'Send to a senior reviewer instead of guessing.',
}

interface Props {
  tokens: Token[]
  tags: ErrorTag[]
  judgements: Record<number, Judgement>
  insertions: Record<number, string[]>
  onJudgements: (updates: Record<number, Judgement>) => void
  onInsertions: (afterWordIndex: number, words: string[]) => void
}

const COLS = 4

export function PassageGrid({ tokens, tags, judgements, insertions, onJudgements, onInsertions }: Props) {
  const byCode = useMemo(() => Object.fromEntries(tags.map((t) => [t.code, t])), [tags])
  const mistakes = useMemo(() => tags.filter((t) => t.countsAsError === true), [tags])
  const notes = useMemo(() => tags.filter((t) => t.countsAsError === false), [tags])
  const special = useMemo(() => tags.filter((t) => t.countsAsError === null), [tags])

  function onRowTagChange(wordIndex: number, e: ChangeEvent<HTMLSelectElement>) {
    const code = e.target.value || null
    onJudgements({ [wordIndex]: judgementFromTag(code, byCode) })
  }

  function TagOptions() {
    return (
      <>
        <option value="">— correct / none —</option>
        {mistakes.length > 0 && (
          <optgroup label="Real mistakes / اصل غلطیاں">
            {mistakes.map((tag) => (
              <option key={tag.code} value={tag.code} title={TAG_HELP[tag.code] ?? tag.label}>
                {tag.code} — {tag.label}
              </option>
            ))}
          </optgroup>
        )}
        {notes.length > 0 && (
          <optgroup label="Just notes / صرف نوٹ">
            {notes.map((tag) => (
              <option key={tag.code} value={tag.code} title={TAG_HELP[tag.code] ?? tag.label}>
                {tag.code} — {tag.label}
              </option>
            ))}
          </optgroup>
        )}
        {special.length > 0 && (
          <optgroup label="Special / خاص">
            {special.map((tag) => (
              <option key={tag.code} value={tag.code} title={TAG_HELP[tag.code] ?? tag.label}>
                {tag.code} — {tag.label}
              </option>
            ))}
          </optgroup>
        )}
      </>
    )
  }

  return (
    <div className="passage-scoring">
      <p className="muted small-text" style={{ marginTop: 0 }}>
        One row per word. Use the dropdown to mark a mistake or note. Empty = correct.
      </p>

      <table className="grid">
        <thead>
          <tr>
            <th>#</th>
            <th style={{ textAlign: 'right' }}>Printed word</th>
            <th>Error tag</th>
            <th>Mark</th>
          </tr>
        </thead>
        <tbody>
          <InsertionSlot afterWordIndex={0} words={insertions[0] ?? []} onChange={(w) => onInsertions(0, w)} colSpan={COLS} />
          {tokens.map((t) => {
            const j = judgements[t.word_index] ?? DEFAULT_OK
            const hasTag = Boolean(j.error_tag)
            const core = t.core ?? t.printed_word
            const lead = t.leading_punct ?? ''
            const trail = t.trailing_punct ?? ''
            const rowClass = ['word-row', j.is_error ? 'judged-err' : hasTag ? 'judged-note' : '']
              .filter(Boolean)
              .join(' ')
            return (
              <Fragment key={t.word_index}>
                <tr className={rowClass} data-word={t.word_index} data-line={t.line_index ?? 1}>
                  <td className="idx">{t.word_index}</td>
                  <td className="word urdu" dir="rtl">
                    {lead ? <span className="pw-punct">{lead}</span> : null}
                    <span className="pw-core">{core}</span>
                    {trail ? <span className="pw-punct">{trail}</span> : null}
                  </td>
                  <td className="tag-cell">
                    <select
                      className="row-tag-dropdown"
                      aria-label={`Error tag for word ${t.word_index}`}
                      value={j.error_tag ?? ''}
                      onChange={(e) => onRowTagChange(t.word_index, e)}
                      title={j.error_tag ? TAG_HELP[j.error_tag] ?? '' : 'Choose a mark'}
                    >
                      <TagOptions />
                    </select>
                  </td>
                  <td className="mark-cell">
                    {j.error_tag ? (
                      <span className={`mark-pill ${j.is_error ? 'err' : 'note'}`}>{j.error_tag}</span>
                    ) : (
                      <span className="muted small-text">correct</span>
                    )}
                  </td>
                </tr>
                <InsertionSlot
                  afterWordIndex={t.word_index}
                  words={insertions[t.word_index] ?? []}
                  onChange={(w) => onInsertions(t.word_index, w)}
                  colSpan={COLS}
                />
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
