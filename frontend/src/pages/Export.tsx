import { useEffect, useState } from 'react'
import { api, downloadExport, downloadExportCsv, errorMessage } from '../api/client'
import { Alert } from '../components/Alert'

export function Export() {
  const [lastExport, setLastExport] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function loadStats() {
    try {
      const s = await api.stats()
      setLastExport(s.last_export_at)
      setSubmitted(s.tasks_submitted)
      setError(null)
    } catch (err) {
      setSubmitted(null)
      setError(`Could not load stats: ${errorMessage(err)}`)
      throw err
    }
  }

  useEffect(() => {
    loadStats().catch(() => undefined)
  }, [])

  async function download(kind: 'json' | 'csv') {
    setBusy(true)
    setError(null)
    try {
      if (kind === 'json') await downloadExport()
      else await downloadExportCsv()
      await loadStats().catch(() => undefined)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>Export</h1>
      <Alert kind="error">{error}</Alert>
      <div className="panel">
        <p>
          Downloads every submitted annotation (Layer 1 and Layer 2) as JSON. Urdu text is included both raw and
          normalised (Annex E.4); the file records the normalisation and schema versions. Withdrawn recordings are
          excluded.
        </p>
        <p className="muted small-text">
          CSV has one row per submission for both layers, with layer number, annotator email, and passage title.
        </p>
        <p className="muted">
          Submitted tasks:{' '}
          {submitted == null ? (error ? 'unavailable' : '…') : submitted} · Last export:{' '}
          {lastExport ? new Date(lastExport).toLocaleString() : 'never'}
        </p>
        <div className="row" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
          <button className="primary big" onClick={() => download('json')} disabled={busy}>
            {busy ? 'Preparing…' : 'Download JSON'}
          </button>
          <button className="big" onClick={() => download('csv')} disabled={busy}>
            Download spreadsheet (CSV)
          </button>
          <button className="small" type="button" disabled={busy} onClick={() => loadStats().catch(() => undefined)}>
            Refresh count
          </button>
        </div>
      </div>
    </>
  )
}
