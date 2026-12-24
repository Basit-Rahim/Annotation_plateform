import { useLayoutEffect, useRef } from 'react'
import { canonicalizeUrduSelection } from '../urduKeyboard'

interface PendingCaret {
  start: number
  end: number
  focus: boolean
}

interface CaretTarget {
  start: number
  end: number
  focus?: boolean
}

/**
 * Keep the caret stable while Urdu keyboard canonicalization rewrites the
 * field. Phone IMEs emit different code points for the same letter; the
 * controlled value is folded on each change.
 */
export function useUrduCaret<T extends HTMLInputElement | HTMLTextAreaElement>(value: string) {
  const ref = useRef<T>(null)
  const pending = useRef<PendingCaret | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    const sel = pending.current
    if (!el || !sel) return
    if (sel.focus) el.focus()
    el.setSelectionRange(sel.start, sel.end)
    pending.current = null
  }, [value])

  function setCanonical(raw: string, caret: CaretTarget, el?: T | null): string {
    const next = canonicalizeUrduSelection(raw, caret.start, caret.end)
    if (next.text === value) {
      const node = el ?? ref.current
      if (node && node.value !== next.text) {
        node.value = next.text
        node.setSelectionRange(next.start, next.end)
      }
      return value
    }
    pending.current = { start: next.start, end: next.end, focus: Boolean(caret.focus) }
    return next.text
  }

  return { ref, setCanonical }
}

export function isComposing(event: Event): boolean {
  return 'isComposing' in event && Boolean((event as InputEvent).isComposing)
}
