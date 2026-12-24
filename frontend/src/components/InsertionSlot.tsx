import { useState, type ChangeEvent, type CompositionEvent } from 'react'
import { isComposing, useUrduCaret } from './useUrduCaret'
import { canonicalizeUrdu, urduFieldProps } from '../urduKeyboard'

interface Props {
  afterWordIndex: number
  words: string[]
  onChange: (words: string[]) => void
  colSpan?: number
  /** Compact control between words on the passage page. */
  inline?: boolean
}

/** Slot where a teacher records words the child inserted (INS). */
export function InsertionSlot({ afterWordIndex, words, onChange, colSpan = 1, inline = false }: Props) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const urdu = useUrduCaret<HTMLInputElement>(draft)

  function add() {
    const text = canonicalizeUrdu(draft).trim()
    if (!text) return
    onChange([...words, text])
    setDraft('')
    setOpen(false)
  }

  function onDraftChange(e: ChangeEvent<HTMLInputElement>) {
    if (isComposing(e.nativeEvent)) {
      setDraft(e.target.value)
      return
    }
    const start = e.target.selectionStart ?? e.target.value.length
    const end = e.target.selectionEnd ?? start
    setDraft(urdu.setCanonical(e.target.value, { start, end }, e.target))
  }

  function onDraftCompositionEnd(e: CompositionEvent<HTMLInputElement>) {
    const start = e.currentTarget.selectionStart ?? e.currentTarget.value.length
    const end = e.currentTarget.selectionEnd ?? start
    setDraft(urdu.setCanonical(e.currentTarget.value, { start, end }, e.currentTarget))
  }

  const label = afterWordIndex === 0 ? 'before word 1' : `after word ${afterWordIndex}`
  const body = (
    <div className={`slot-body ${inline ? 'inline' : ''}`}>
      {words.map((w, i) => (
        <span key={i} className="ins-chip">
          <span className="badge">INS</span>
          <span className="urdu">{w}</span>
          <button
            className="slot-toggle"
            aria-label={`Remove inserted word ${w}`}
            onClick={() => onChange(words.filter((_, j) => j !== i))}
          >
            ✕
          </button>
        </span>
      ))}
      {open ? (
        <>
          <input
            ref={urdu.ref}
            className="urdu"
            {...urduFieldProps}
            autoFocus
            value={draft}
            placeholder="لفظ"
            aria-label={`Inserted word ${label}`}
            onChange={onDraftChange}
            onCompositionEnd={onDraftCompositionEnd}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add()
              if (e.key === 'Escape') setOpen(false)
            }}
          />
          <button className="small primary" disabled={!draft.trim()} onClick={add}>
            Add
          </button>
          <button className="small" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </>
      ) : (
        <button className="slot-toggle" title={`Insert word ${label}`} onClick={() => setOpen(true)}>
          + Insert
        </button>
      )}
    </div>
  )

  if (inline) {
    return (
      <span className={`slot-inline ${words.length ? 'has-items' : ''} ${open ? 'open' : ''}`} data-slot={afterWordIndex}>
        {body}
      </span>
    )
  }

  return (
    <tr className={`slot ${words.length ? 'has-items' : ''} ${open ? 'open' : ''}`} data-slot={afterWordIndex}>
      <td colSpan={colSpan}>{body}</td>
    </tr>
  )
}
