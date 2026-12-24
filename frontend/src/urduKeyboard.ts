/**
 * Fold phone and Arabic-keyboard Urdu into one set of code points.
 *
 * Keep this in step with backend/app/services/urdu_keyboard.py. It only
 * removes encoding differences (lookalike letters, presentation forms,
 * invisible bidi marks). It does not strip punctuation, diacritics, or
 * turn digits into words.
 */

const LOOKALIKE: Record<number, string> = {
  0x064a: '\u06CC',
  0x0649: '\u06CC',
  0x0643: '\u06A9',
  0x0647: '\u06C1',
  0x0629: '\u06C1',
  0x06c3: '\u06C1',
  0x06c2: '\u06C0',
  0x0660: '\u06F0',
  0x0661: '\u06F1',
  0x0662: '\u06F2',
  0x0663: '\u06F3',
  0x0664: '\u06F4',
  0x0665: '\u06F5',
  0x0666: '\u06F6',
  0x0667: '\u06F7',
  0x0668: '\u06F8',
  0x0669: '\u06F9',
}

function isDropped(cp: number): boolean {
  const ch = String.fromCodePoint(cp)
  if (/\p{Cf}/u.test(ch)) return true
  return (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)
}

function foldCodePoint(cp: number): string {
  if (isDropped(cp)) return ''
  const ch = String.fromCodePoint(cp)
  if (/\p{Zs}/u.test(ch)) return ' '
  let expanded = ch
  if ((cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfefe)) {
    expanded = ch.normalize('NFKC')
  }
  let out = ''
  for (const part of expanded) {
    const p = part.codePointAt(0)!
    if (p >= 0x0660 && p <= 0x0669) out += String.fromCodePoint(0x06f0 + (p - 0x0660))
    else out += LOOKALIKE[p] ?? part
  }
  return out
}

export interface UrduSelection {
  text: string
  start: number
  end: number
}

function foldWithCaret(text: string, start: number, end: number): UrduSelection {
  let out = ''
  let outStart = 0
  let outEnd = 0
  let startDone = false
  let endDone = false
  let i = 0
  while (i < text.length) {
    if (text[i] === '\r') {
      const consume = i + 1 < text.length && text[i + 1] === '\n' ? 2 : 1
      const next = i + consume
      if (!startDone && start <= next) {
        outStart = out.length + (start <= i ? 0 : 1)
        startDone = true
      }
      if (!endDone && end <= next) {
        outEnd = out.length + (end <= i ? 0 : 1)
        endDone = true
      }
      out += '\n'
      i = next
      continue
    }
    const cp = text.codePointAt(i)!
    const len = cp > 0xffff ? 2 : 1
    const repl = foldCodePoint(cp)
    const next = i + len
    if (!startDone && start <= next) {
      outStart = out.length + (start <= i ? 0 : repl.length)
      startDone = true
    }
    if (!endDone && end <= next) {
      outEnd = out.length + (end <= i ? 0 : repl.length)
      endDone = true
    }
    out += repl
    i = next
  }
  if (!startDone) outStart = out.length
  if (!endDone) outEnd = out.length
  return { text: out, start: outStart, end: outEnd }
}

function nfcWithCaret(text: string, start: number, end: number): UrduSelection {
  let out = ''
  let outStart = 0
  let outEnd = 0
  let startDone = false
  let endDone = false
  let i = 0
  while (i < text.length) {
    let j = i + (text.codePointAt(i)! > 0xffff ? 2 : 1)
    while (j < text.length && /\p{M}/u.test(String.fromCodePoint(text.codePointAt(j)!))) {
      j += text.codePointAt(j)! > 0xffff ? 2 : 1
    }
    const cluster = text.slice(i, j).normalize('NFC')
    if (!startDone && start <= j) {
      outStart = out.length + (start <= i ? 0 : cluster.length)
      startDone = true
    }
    if (!endDone && end <= j) {
      outEnd = out.length + (end <= i ? 0 : cluster.length)
      endDone = true
    }
    out += cluster
    i = j
  }
  if (!startDone) outStart = out.length
  if (!endDone) outEnd = out.length
  return { text: out, start: outStart, end: outEnd }
}

export function canonicalizeUrduSelection(text: string, start: number, end: number): UrduSelection {
  const folded = foldWithCaret(text, start, end)
  const nfc = nfcWithCaret(folded.text, folded.start, folded.end)
  // Same-length swap, so the caret indexes stay valid.
  return { text: nfc.text.replace(/\u06C2/g, '\u06C0'), start: nfc.start, end: nfc.end }
}

export function canonicalizeUrdu(text: string): string {
  return canonicalizeUrduSelection(text, 0, 0).text
}

export const urduFieldProps = {
  dir: 'rtl' as const,
  lang: 'ur',
  autoCapitalize: 'off' as const,
  autoCorrect: 'off' as const,
  autoComplete: 'off',
  spellCheck: false as const,
}
