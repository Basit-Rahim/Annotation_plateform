import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api/client'
import type { Passage, PassagePdfPreviewItem } from '../api/types'
import { Alert } from '../components/Alert'

type PreviewRow = PassagePdfPreviewItem & { selected: boolean; open: boolean }

export function Passages() {
  const [passages, setPassages] = useState<Passage[]>([])
  const [code, setCode] = useState('')
  const [title, setTitle] = useState('')
  const [titleUrdu, setTitleUrdu] = useState('')
  const [titleEn, setTitleEn] = useState('')
  const [level, setLevel] = useState('')
  const [grade, setGrade] = useState('')
  const [text, setText] = useState('')
  const [openView, setOpenView] = useState<{ id: string; mode: 'passage' | 'words' } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [pdfName, setPdfName] = useState<string | null>(null)
  const [previewFilename, setPreviewFilename] = useState<string | null>(null)
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.passages().then(setPassages).catch((err) => setError(errorMessage(err)))
  }, [])

  const preview = text.split(/\s+/).filter(Boolean)
  const selectedNew = previewRows.filter((r) => r.selected && r.status === 'new')

  async function onDelete(p: Passage) {
    if (!window.confirm(`Delete passage ${p.code} (${p.title})? This cannot be undone.`)) return
    setError(null)
    setSuccess(null)
    try {
      await api.deletePassage(p.id)
      setPassages((all) => all.filter((x) => x.id !== p.id))
      setSuccess(`Passage ${p.code} deleted.`)
    } catch (err) {
      setError(errorMessage(err))
    }
  }


  function composeTitle(urdu: string, en: string, lvl: string, gr: string) {
    const u = urdu.trim()
    const e = en.trim()
    const l = lvl.trim()
    const g = gr.trim()
    if (u && e && g && l) return `${u} — ${e} (Grade ${g}, ${l})`
    if (u && e && l) return `${u} — ${e} (${l})`
    if (u && e) return `${u} — ${e}`
    return u || e || title
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccess(null)
    try {
      const composed = composeTitle(titleUrdu, titleEn, level, grade)
      const p = await api.createPassage({
        code,
        title: composed || title,
        urdu_text: text,
        title_urdu: titleUrdu.trim() || null,
        title_en: titleEn.trim() || null,
        level: level.trim() || null,
        grade: grade.trim() ? Number(grade) : null,
      })
      setPassages((all) => [...all, p].sort((a, b) => a.code.localeCompare(b.code)))
      setSuccess(`Passage ${p.code} created with ${p.tokens.length} words.`)
      setOpenView({ id: p.id, mode: 'passage' })
      setCode('')
      setTitle('')
      setTitleUrdu('')
      setTitleEn('')
      setLevel('')
      setGrade('')
      setText('')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  function clearPreview() {
    setPreviewFilename(null)
    setPreviewRows([])
    setPdfName(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function onUploadPdf(e: FormEvent) {
    e.preventDefault()
    const file = fileRef.current?.files?.[0]
    if (!file) {
      setError('Choose a PDF file first.')
      return
    }
    setError(null)
    setSuccess(null)
    setUploading(true)
    try {
      const result = await api.previewPassagesPdf(file)
      setPreviewFilename(result.filename)
      setPreviewRows(
        result.passages.map((p) => ({
          ...p,
          selected: p.status === 'new',
          open: false,
        })),
      )
      setSuccess(
        `Parsed ${result.passages.length} passage(s) from “${result.filename}”. Review below, then create.`,
      )
    } catch (err) {
      setError(errorMessage(err))
      setPreviewFilename(null)
      setPreviewRows([])
    } finally {
      setUploading(false)
    }
  }

  function updateRow(code: string, patch: Partial<PreviewRow>) {
    setPreviewRows((rows) => rows.map((r) => (r.code === code ? { ...r, ...patch } : r)))
  }

  async function onConfirmPreview() {
    if (!previewFilename || selectedNew.length === 0) {
      setError('Select at least one new passage to create.')
      return
    }
    setError(null)
    setSuccess(null)
    setConfirming(true)
    try {
      const result = await api.confirmPassagesPdf({
        filename: previewFilename,
        passages: selectedNew.map((r) => ({
          code: r.code,
          title: r.title,
          urdu_text: r.urdu_text,
          title_urdu: r.title_urdu,
          title_en: r.title_en,
          level: r.level,
          grade: r.grade,
        })),
      })
      if (result.created.length) {
        setPassages((all) => {
          const byCode = new Map(all.map((p) => [p.code, p]))
          for (const p of result.created) byCode.set(p.code, p)
          return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code))
        })
      }
      const created = result.created.map((p) => p.code).join(', ') || 'none'
      const skipped = result.skipped.map((s) => s.code).join(', ') || 'none'
      setSuccess(
        `Created ${result.created.length} (${created}). Skipped ${result.skipped.length} existing (${skipped}).`,
      )
      clearPreview()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setConfirming(false)
    }
  }

  return (
    <>
      <h1>Passages</h1>
      <Alert kind="error">{error}</Alert>
      <Alert kind="success">{success}</Alert>

      <form className="panel" onSubmit={onUploadPdf}>
        <h2 style={{ marginTop: 0 }}>Upload PDF</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Supports <b>Triplet print-ready</b> PDFs (one page per passage:{" "}
          <code>Triplet N · theme · Grade G, level</code>, bold Urdu title, then body → codes{" "}
          <code>T01-G2</code>…<code>T06-G4</code>) and generic PDFs with a <b>bold Urdu title</b> then
          paragraph (auto <code>P01</code>…). Review and edit before creating — nothing is saved until
          you confirm. Existing codes are never overwritten.
        </p>
        <div className="row" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <label className="field" style={{ margin: 0 }}>
            PDF file
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => {
                setPdfName(e.target.files?.[0]?.name ?? null)
                setPreviewFilename(null)
                setPreviewRows([])
              }}
            />
          </label>
          <button className="primary" type="submit" disabled={uploading || !pdfName}>
            {uploading ? 'Parsing…' : 'Parse PDF'}
          </button>
          {pdfName && <span className="muted small-text">{pdfName}</span>}
        </div>
      </form>

      {previewRows.length > 0 && previewFilename && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Review before creating</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            From <b>{previewFilename}</b>. Existing codes stay unchanged. Edit text if needed, then create the
            selected new passages.
          </p>
          {previewRows.map((row) => (
            <div
              key={row.code}
              style={{
                borderTop: '1px solid var(--border)',
                padding: '0.85rem 0',
              }}
            >
              <div className="row" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                <label className="check" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={row.selected}
                    disabled={row.status === 'exists'}
                    onChange={(e) => updateRow(row.code, { selected: e.target.checked })}
                  />{' '}
                  <b>{row.code}</b>
                </label>
                <span className="muted small-text">{row.word_count} words</span>
                {row.status === 'exists' ? (
                  <span className="badge submitted" title={row.existing_title ?? undefined}>
                    already exists — skipped
                  </span>
                ) : (
                  <span className="badge">new</span>
                )}
                <button className="small" type="button" onClick={() => updateRow(row.code, { open: !row.open })}>
                  {row.open ? 'Hide text' : 'Show text'}
                </button>
              </div>
              {row.open && (
                <div style={{ marginTop: '0.65rem' }}>
                  <div className="form-grid">
                    <label className="field">
                      Urdu title
                      <input
                        className="urdu"
                        dir="rtl"
                        lang="ur"
                        value={row.title_urdu ?? ''}
                        disabled={row.status === 'exists'}
                        onChange={(e) => updateRow(row.code, { title_urdu: e.target.value || null })}
                      />
                    </label>
                    <label className="field">
                      English title
                      <input
                        value={row.title_en ?? ''}
                        disabled={row.status === 'exists'}
                        onChange={(e) => updateRow(row.code, { title_en: e.target.value || null })}
                      />
                    </label>
                    <label className="field">
                      Difficulty
                      <input
                        value={row.level ?? ''}
                        disabled={row.status === 'exists'}
                        onChange={(e) => updateRow(row.code, { level: e.target.value || null })}
                      />
                    </label>
                    <label className="field">
                      Grade
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={row.grade ?? ''}
                        disabled={row.status === 'exists'}
                        onChange={(e) =>
                          updateRow(row.code, {
                            grade: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                  <label className="field" style={{ marginTop: '0.5rem' }}>
                    Display title
                    <input
                      value={row.title}
                      disabled={row.status === 'exists'}
                      onChange={(e) => updateRow(row.code, { title: e.target.value })}
                    />
                  </label>
                  <label className="field" style={{ marginTop: '0.5rem' }}>
                    Urdu text
                    <textarea
                      className="urdu"
                      dir="rtl"
                      lang="ur"
                      rows={4}
                      value={row.urdu_text}
                      disabled={row.status === 'exists'}
                      onChange={(e) =>
                        updateRow(row.code, {
                          urdu_text: e.target.value,
                          word_count: e.target.value.split(/\s+/).filter(Boolean).length,
                        })
                      }
                    />
                  </label>
                </div>
              )}
            </div>
          ))}
          <div className="row" style={{ marginTop: '0.75rem', flexWrap: 'wrap', gap: '0.75rem' }}>
            <button
              className="primary"
              type="button"
              disabled={confirming || selectedNew.length === 0}
              onClick={onConfirmPreview}
            >
              {confirming ? 'Creating…' : `Create ${selectedNew.length} selected`}
            </button>
            <button type="button" disabled={confirming} onClick={clearPreview}>
              Cancel
            </button>
            <span className="muted small-text">
              {selectedNew.length} of {previewRows.filter((r) => r.status === 'new').length} new selected
            </span>
          </div>
        </div>
      )}

      <form className="panel" onSubmit={onCreate}>
        <h2 style={{ marginTop: 0 }}>New passage</h2>
        <div className="form-grid">
          <label className="field">
            Code
            <input required placeholder="P01" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <label className="field">
            Difficulty
            <input
              placeholder="Medium"
              value={level}
              onChange={(e) => {
                setLevel(e.target.value)
                setTitle(composeTitle(titleUrdu, titleEn, e.target.value, grade))
              }}
            />
          </label>
          <label className="field">
            Grade
            <input
              type="number"
              min={1}
              max={12}
              placeholder="optional"
              value={grade}
              onChange={(e) => {
                setGrade(e.target.value)
                setTitle(composeTitle(titleUrdu, titleEn, level, e.target.value))
              }}
            />
          </label>
          <label className="field">
            Urdu title
            <input
              className="urdu"
              dir="rtl"
              lang="ur"
              required
              value={titleUrdu}
              onChange={(e) => {
                setTitleUrdu(e.target.value)
                setTitle(composeTitle(e.target.value, titleEn, level, grade))
              }}
            />
          </label>
          <label className="field">
            English title
            <input
              value={titleEn}
              onChange={(e) => {
                setTitleEn(e.target.value)
                setTitle(composeTitle(titleUrdu, e.target.value, level, grade))
              }}
            />
          </label>
        </div>
        <label className="field" style={{ marginTop: '0.75rem' }}>
          Display title
          <input required value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field" style={{ marginTop: '0.75rem' }}>
          Urdu text (split into words on whitespace)
          <textarea
            className="urdu"
            dir="rtl"
            lang="ur"
            required
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <button className="primary" type="submit">
            Create passage
          </button>
          <span className="muted small-text">{preview.length} words</span>
        </div>
      </form>

      <h2>Existing passages</h2>
      {passages.length === 0 && <p className="muted">No passages yet.</p>}
      <div className="scroll-x"><table className="data">
        <tbody>
          {passages.map((p) => (
            <tr key={p.id}>
              <td style={{ width: '6rem', verticalAlign: 'top' }}>
                <b>{p.code}</b>
              </td>
              <td>
                <div className="row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span className="urdu" dir="rtl" lang="ur">
                    {p.title_urdu || p.title}
                  </span>
                  {p.title_en && <span>{p.title_en}</span>}
                  {p.level && <span className="badge">{p.level}</span>}
                  {p.grade != null && <span className="badge">Grade {p.grade}</span>}
                  <span className="muted small-text">{p.tokens.length} words</span>
                  <span className="muted small-text">
                    {p.recording_count === 0 ? 'not used yet' : `used by ${p.recording_count} recording(s)`}
                  </span>
                  <button
                    className="small"
                    type="button"
                    onClick={() =>
                      setOpenView(
                        openView?.id === p.id && openView.mode === 'passage'
                          ? null
                          : { id: p.id, mode: 'passage' },
                      )
                    }
                  >
                    {openView?.id === p.id && openView.mode === 'passage' ? 'Hide passage' : 'Show passage'}
                  </button>
                  <button
                    className="small"
                    type="button"
                    onClick={() =>
                      setOpenView(
                        openView?.id === p.id && openView.mode === 'words' ? null : { id: p.id, mode: 'words' },
                      )
                    }
                  >
                    {openView?.id === p.id && openView.mode === 'words' ? 'Hide words' : 'Show words'}
                  </button>
                  <button
                    className="small danger"
                    disabled={p.recording_count > 0}
                    title={p.recording_count > 0 ? 'Delete the recordings that use this passage first' : 'Delete passage'}
                    onClick={() => onDelete(p)}
                  >
                    Delete
                  </button>
                </div>
                {openView?.id === p.id && openView.mode === 'passage' && (
                  <div style={{ marginTop: '0.65rem', maxWidth: '48rem' }}>
                    <p className="muted small-text">
                      Edit text to join/split words (e.g. کیونکہ vs کیوں کہ), then rebuild tokens. Newlines = sheet lines.
                    </p>
                    <textarea
                      className="urdu"
                      dir="rtl"
                      lang="ur"
                      style={{ width: '100%', minHeight: '8rem', lineHeight: 1.9 }}
                      defaultValue={p.urdu_text}
                      id={`retok-${p.id}`}
                    />
                    <button
                      className="small primary"
                      style={{ marginTop: '0.4rem' }}
                      type="button"
                      onClick={async () => {
                        const el = document.getElementById(`retok-${p.id}`) as HTMLTextAreaElement | null
                        if (!el) return
                        setError(null)
                        setSuccess(null)
                        try {
                          const updated = await api.retokenizePassage(p.id, el.value)
                          setPassages((all) => all.map((x) => (x.id === p.id ? updated : x)))
                          setSuccess(`Passage ${updated.code} retokenized · ${updated.tokens.length} words.`)
                        } catch (err) {
                          setError(errorMessage(err))
                        }
                      }}
                    >
                      Rebuild words (join/split)
                    </button>
                  </div>
                )}
                {openView?.id === p.id && openView.mode === 'words' && (
                  <table className="grid" style={{ marginTop: '0.5rem' }}>
                    <tbody>
                      {p.tokens.map((t) => (
                        <tr key={t.word_index}>
                          <td className="idx">{t.word_index}</td>
                          <td className="word urdu">{t.printed_word}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  )
}
