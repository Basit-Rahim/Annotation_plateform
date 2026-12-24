import { canonicalizeUrdu, canonicalizeUrduSelection } from '../src/urduKeyboard.ts'

const cases: Array<[string, string]> = [
  ['\u200fبيت كتاب\u200c وه کیا۔', 'بیت کتاب وہ کیا۔'],
  ['على', 'علی'],
  ['مدرسة', 'مدرسہ'],
  ['\u06C3', 'ہ'],
  ['\uFEF1', 'ی'],
  ['\uFEDB', 'ک'],
  ['\uFEEB', 'ہ'],
  ['\uFEFB', 'لا'],
  ['\u061Cبیت\u200D\u200B\uFEFF\u202A\u202C\u2066\u2069', 'بیت'],
  ['بیت\u202Fکتاب', 'بیت کتاب'],
  ['بیت\r\nکتاب\r', 'بیت\nکتاب\n'],
  ['ا\u0653م', 'آم'],
  ['ہ\u0654', '\u06C0'],
  ['\u06C2', '\u06C0'],
  ['٥ بچے', '۵ بچے'],
  ['۵ بچے ہیں۔', '۵ بچے ہیں۔'],
  ['پڑھنا [unintelligible] ئ ے ھ گھر', 'پڑھنا [unintelligible] ئ ے ھ گھر'],
]

let failed = 0

const diacritics = 'مَحَبَّت'
const foldedMarks = canonicalizeUrdu(diacritics)
if (foldedMarks !== diacritics.normalize('NFC') || foldedMarks === 'محبت') {
  failed += 1
  console.error('diacritics', [...foldedMarks].map((c) => c.codePointAt(0)!.toString(16)).join(' '))
}

for (const [raw, expected] of cases) {
  const got = canonicalizeUrdu(raw)
  if (got !== expected) {
    failed += 1
    console.error('MISMATCH')
    console.error(' raw ', [...raw].map((c) => c.codePointAt(0)!.toString(16)).join(' '))
    console.error(' got ', [...got].map((c) => c.codePointAt(0)!.toString(16)).join(' '))
    console.error(' want', [...expected].map((c) => c.codePointAt(0)!.toString(16)).join(' '))
  }
  if (canonicalizeUrdu(got) !== got) {
    failed += 1
    console.error('not idempotent', got)
  }
}

const caret = canonicalizeUrduSelection('\u200Fبیت', 1, 1)
if (caret.text !== 'بیت' || caret.start !== 0 || caret.end !== 0) {
  failed += 1
  console.error('caret after stripped mark', caret)
}
const lig = canonicalizeUrduSelection('\uFEFB', 1, 1)
if (lig.text !== 'لا' || lig.start !== 2) {
  failed += 1
  console.error('caret after ligature', lig)
}

if (failed) {
  console.error(`${failed} failed`)
  process.exit(1)
}
console.log(`ok ${cases.length} cases`)
