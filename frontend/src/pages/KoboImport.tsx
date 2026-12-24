import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errorMessage } from '../api/client'
import {
  DEFAULT_FIELD_MAP,
  loadKoboCredentials,
  saveKoboCredentials as saveKoboCredentialsLocal,
  type KoboCredentials,
  type KoboFieldMap,
  type KoboServer,
} from '../api/koboLive'
import type { KoboConfig, KoboMode, KoboSubmissionRow } from '../api/types'
import { Alert } from '../components/Alert'

export function KoboImport() {
  const [config, setConfig] = useState<KoboConfig | null>(null)
  const [rows, setRows] = useState<KoboSubmissionRow[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [filter, setFilter] = useState<'pending' | 'imported' | 'all'>('pending')
  const [creds, setCreds] = useState<KoboCredentials>(() => loadKoboCredentials())
  const [showMap, setShowMap] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [importProgress, setImportProgress] = useState<{
    total: number
    done: number
    uploaded: number
    skipped: number
    failed: number
    current: string | null
  } | null>(null)

  const load = useCallback(async () => {
    const [cfg, list] = await Promise.all([api.koboConfig(), api.koboList()])
    setConfig(cfg)
    setRows(list)
  }, [])

  useEffect(() => {
    load().catch((err) => setError(errorMessage(err)))
  }, [load])

  const visible = useMemo(() => {
    if (filter === 'pending') return rows.filter((r) => !r.imported)
    if (filter === 'imported') return rows.filter((r) => r.imported)
    return rows
  }, [rows, filter])

  function setFieldMap<K extends keyof KoboFieldMap>(key: K, value: string) {
    setCreds((c) => ({ ...c, field_map: { ...c.field_map, [key]: value } }))
  }

  function toggle(id: string) {
    setSelected((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]))
  }

  function selectVisiblePending() {
    setSelected(visible.filter((r) => !r.imported).map((r) => r.id))
  }

  const selectableVisible = useMemo(() => visible.filter((r) => !r.imported), [visible])
  const allVisibleSelected =
    selectableVisible.length > 0 && selectableVisible.every((r) => selected.includes(r.id))

  function selectAllVisible() {
    setSelected(selectableVisible.map((r) => r.id))
  }

  function toggleSelectAllVisible() {
    if (allVisibleSelected) setSelected([])
    else selectAllVisible()
  }

  async function saveCredentials() {
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      saveKoboCredentialsLocal(creds)
      const cfg = await api.koboSaveCredentials(creds)
      setConfig(cfg)
      setSuccess('Kobo credentials saved on the server for this deployment.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function setMode(mode: KoboMode) {
    setBusy(true)
    setError(null)
    try {
      setConfig(await api.koboSetMode(mode))
      setSuccess(mode === 'live' ? 'Using live kobotoolbox.org' : 'Using local mock Kobo feed')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function testConnection() {
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      await api.koboSaveCredentials(creds)
      const result = await api.koboTestConnection()
      setConfig(await api.koboConfig())
      setSuccess(`Connected to Kobo. Form has ${result.count} submission(s).`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function sync() {
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      if ((config?.mode ?? 'live') === 'live') {
        await api.koboSaveCredentials(creds)
      }
      const list = await api.koboSync()
      setRows(list)
      setConfig(await api.koboConfig())
      setSuccess(
        (config?.mode ?? 'live') === 'live'
          ? `Synced ${list.length} submission(s) from kobotoolbox.org.`
          : `Synced ${list.length} submission(s) from mock Kobo.`,
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function importSelected() {
    if (!selected.length) {
      setError('Select at least one pending submission')
      return
    }
    const queue = [...selected]
    const byId = new Map(rows.map((r) => [r.id, r]))
    setBusy(true)
    setError(null)
    setSuccess(null)
    setImportProgress({
      total: queue.length,
      done: 0,
      uploaded: 0,
      skipped: 0,
      failed: 0,
      current: byId.get(queue[0])?.audio_filename ?? queue[0],
    })

    let uploaded = 0
    let skipped = 0
    let failed = 0
    let already = 0
    let passages = 0
    let recordings = 0
    let tasks = 0
    const remaining = new Set(queue)
    const failNotes: string[] = []
    const problemSkips: string[] = []

    const isBenignSkip = (reason: string) =>
      /already imported|recording already exists|already imported or missing/i.test(reason)

    try {
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i]
        const row = byId.get(id)
        const label = row?.audio_filename || row?.passage_title || id
        setImportProgress({
          total: queue.length,
          done: i,
          uploaded,
          skipped,
          failed,
          current: label,
        })
        try {
          const result = await api.koboImport([id])
          uploaded += result.imported
          skipped += result.skipped
          passages += result.passages_created
          recordings += result.recordings_created
          tasks += result.tasks_created
          for (const reason of result.skip_reasons ?? []) {
            if (isBenignSkip(reason)) {
              already += 1
              remaining.delete(id)
              setRows((all) => all.map((r) => (r.id === id ? { ...r, imported: true } : r)))
            } else {
              problemSkips.push(reason)
            }
          }
          if (result.imported > 0) {
            remaining.delete(id)
            setRows((all) => all.map((r) => (r.id === id ? { ...r, imported: true } : r)))
          }
        } catch (err) {
          failed += 1
          failNotes.push(`${label}: ${errorMessage(err)}`)
        }
        setImportProgress({
          total: queue.length,
          done: i + 1,
          uploaded,
          skipped,
          failed,
          current: i + 1 < queue.length ? (byId.get(queue[i + 1])?.audio_filename ?? queue[i + 1]) : null,
        })
      }
      setSelected([...remaining])
      await load()
      const summary =
        `Imported ${uploaded} of ${queue.length}` +
        ` · uploaded audio ${recordings}` +
        (already ? ` · already on server ${already}` : '') +
        (skipped - already > 0 ? ` · skipped ${skipped - already}` : '') +
        (failed ? ` · failed ${failed}` : '') +
        ` · passages ${passages}` +
        ` · tasks ${tasks}.`
      setSuccess(summary)
      const notes = [...failNotes, ...problemSkips]
      if (notes.length) {
        setError(notes.slice(0, 5).join(' · ') + (notes.length > 5 ? ` · +${notes.length - 5} more` : ''))
      }
    } finally {
      setBusy(false)
      setImportProgress(null)
    }
  }

  async function resetFeed() {
    if (!window.confirm('Reset the mock Kobo feed? Live credentials are kept.')) return
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      setRows(await api.koboResetMockFeed())
      setConfig(await api.koboConfig())
      setSelected([])
      setSuccess('Mock Kobo feed reset.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const mode = config?.mode ?? 'live'

  return (
    <>
      <h1>Kobo import</h1>
      <p className="muted">
        Pull submissions from <b>kobotoolbox.org</b>, then import selected rows into this server (passages, audio, and
        Layer 1/2 tasks). Credentials are saved for sync on this deployment.
      </p>
      <Alert kind="error">{error}</Alert>
      <Alert kind="success">{success}</Alert>

      <div className="panel">
        <div className="row">
          <h2 style={{ marginTop: 0, marginBottom: 0 }}>Connection</h2>
          <div className="spacer" />
          <button type="button" className={`small ${mode === 'live' ? 'primary' : ''}`} disabled={busy} onClick={() => void setMode('live')}>
            Live Kobo
          </button>
          <button type="button" className={`small ${mode === 'mock' ? 'primary' : ''}`} disabled={busy} onClick={() => void setMode('mock')}>
            Mock feed
          </button>
        </div>

        {mode === 'live' ? (
          <>
            <p className="muted small-text" style={{ marginTop: '0.75rem' }}>
              Get your token from{' '}
              <a href="https://kf.kobotoolbox.org/#/account/security" target="_blank" rel="noreferrer">
                Account → Security / API key
              </a>
              . Asset UID is in the form URL (<code>/forms/&lt;UID&gt;</code>).
            </p>
            <div className="form-grid" style={{ marginTop: '0.75rem' }}>
              <label className="field">
                Server
                <select
                  value={creds.server}
                  onChange={(e) => setCreds((c) => ({ ...c, server: e.target.value as KoboServer }))}
                >
                  <option value="kf">kf.kobotoolbox.org (Global)</option>
                  <option value="eu">eu.kobotoolbox.org (EU)</option>
                </select>
              </label>
              <label className="field">
                Asset / form UID
                <input
                  required
                  placeholder="aXXXXXXXXXXXXXXXXXX"
                  value={creds.asset_uid}
                  onChange={(e) => setCreds((c) => ({ ...c, asset_uid: e.target.value.trim() }))}
                />
              </label>
              <label className="field" style={{ gridColumn: '1 / -1' }}>
                API token
                <input
                  type="password"
                  required
                  autoComplete="off"
                  placeholder="Paste Kobo API token"
                  value={creds.api_token}
                  onChange={(e) => setCreds((c) => ({ ...c, api_token: e.target.value.trim() }))}
                />
              </label>
            </div>

            <div className="row" style={{ marginTop: '0.75rem' }}>
              <button type="button" className="small" onClick={() => setShowMap((v) => !v)}>
                {showMap ? 'Hide field mapping' : 'Field mapping'}
              </button>
              <span className="muted small-text">Comma-separated question names; first match wins.</span>
            </div>
            {showMap && (
              <div className="form-grid" style={{ marginTop: '0.75rem' }}>
                {(Object.keys(DEFAULT_FIELD_MAP) as (keyof KoboFieldMap)[]).map((key) => (
                  <label className="field" key={key}>
                    {key}
                    <input value={creds.field_map[key]} onChange={(e) => setFieldMap(key, e.target.value)} />
                  </label>
                ))}
              </div>
            )}

            <div className="row" style={{ marginTop: '0.75rem' }}>
              <button className="primary" disabled={busy} onClick={() => void saveCredentials()}>
                Save credentials
              </button>
              <button disabled={busy} onClick={() => void testConnection()}>
                Test connection
              </button>
              <button className="primary" disabled={busy} onClick={() => void sync()}>
                {busy ? 'Working…' : 'Sync from kobotoolbox.org'}
              </button>
            </div>
          </>
        ) : (
          <div className="row" style={{ marginTop: '0.75rem' }}>
            <button className="primary" disabled={busy} onClick={() => void sync()}>
              {busy ? 'Working…' : 'Sync mock feed'}
            </button>
            <button disabled={busy} onClick={() => void resetFeed()}>
              Reset mock feed
            </button>
          </div>
        )}

        {config && (
          <p className="muted small-text" style={{ marginTop: '0.75rem' }}>
            Mode: {config.mode} · {config.base_url} · asset {config.asset_uid || '—'} · token{' '}
            {config.token_preview || '—'} · last sync{' '}
            {config.last_synced_at ? new Date(config.last_synced_at).toLocaleString() : 'never'} · pending{' '}
            {config.pending_count} · imported {config.imported_count}
          </p>
        )}
      </div>

      <div className="row" style={{ marginBottom: '0.75rem' }}>
        <label className="field" style={{ width: '12rem' }}>
          Show
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="pending">Pending</option>
            <option value="imported">Imported</option>
            <option value="all">All</option>
          </select>
        </label>
        <button className="small" type="button" onClick={selectAllVisible} disabled={selectableVisible.length === 0}>
          Select all
        </button>
        <button className="small" type="button" onClick={selectVisiblePending} disabled={selectableVisible.length === 0}>
          Select pending
        </button>
        <button className="small" type="button" onClick={() => setSelected([])} disabled={selected.length === 0}>
          Clear selection
        </button>
        <span className="muted small-text">{selected.length} selected · {visible.length} shown</span>
        <div className="spacer" />
        <button className="primary" disabled={busy || selected.length === 0} onClick={() => void importSelected()}>
          {importProgress
            ? `Importing ${importProgress.done}/${importProgress.total}…`
            : 'Import & save locally'}
        </button>
      </div>

      {importProgress && (
        <div className="panel import-progress" style={{ marginBottom: '1rem' }}>
          <div className="row" style={{ justifyContent: 'space-between', gap: '1rem' }}>
            <strong>
              Importing {importProgress.done} / {importProgress.total}
            </strong>
            <span className="muted small-text">
              Uploaded {importProgress.uploaded}
              {importProgress.skipped ? ` · skipped ${importProgress.skipped}` : ''}
              {importProgress.failed ? ` · failed ${importProgress.failed}` : ''}
            </span>
          </div>
          <div className="progress-track" aria-hidden="true">
            <div
              className="progress-fill"
              style={{
                width: `${importProgress.total ? (100 * importProgress.done) / importProgress.total : 0}%`,
              }}
            />
          </div>
          <p className="muted small-text" style={{ margin: '0.5rem 0 0' }}>
            {importProgress.current ? `Downloading & saving: ${importProgress.current}` : 'Finishing…'}
          </p>
        </div>
      )}

      {visible.length === 0 ? (
        <p className="muted">No submissions yet. Configure Kobo and sync, or switch to mock feed.</p>
      ) : (
        <div className="scroll-x"><table className="data">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Select all visible"
                  disabled={selectableVisible.length === 0}
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                />
              </th>
              <th>Submitted</th>
              <th>Passage</th>
              <th>Passage available</th>
              <th>Audio</th>
              <th>Grade</th>
              <th>Gender</th>
              <th>Source</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id} style={r.imported ? { opacity: 0.65 } : undefined}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.id}`}
                    disabled={r.imported}
                    checked={selected.includes(r.id)}
                    onChange={() => toggle(r.id)}
                  />
                </td>
                <td>{new Date(r.submitted_at).toLocaleString()}</td>
                <td>
                  <b>{r.passage_code !== 'KOBOTOOL' ? r.passage_code : '—'}</b>
                  <div style={{ marginTop: '0.2rem' }}>
                    {r.passage_title}
                    {r.passage_level ? (
                      <span className="muted small-text"> · {r.passage_level}</span>
                    ) : null}
                    {r.passage_grade != null ? (
                      <span className="muted small-text"> · Grade {r.passage_grade}</span>
                    ) : null}
                  </div>
                  {r.urdu_text && /[\u0600-\u06FF]/.test(r.urdu_text) ? (
                    <div className="urdu muted small-text" style={{ marginTop: '0.25rem', lineHeight: 1.8 }} dir="rtl">
                      {r.urdu_text.length > 120 ? `${r.urdu_text.slice(0, 120)}…` : r.urdu_text}
                    </div>
                  ) : null}
                </td>
                <td>
                  {r.passage_matched || (r.passage_code && r.passage_code !== 'KOBOTOOL') ? (
                    <span className="badge submitted">Yes · {r.passage_code}</span>
                  ) : (
                    <span className="badge available">No</span>
                  )}
                </td>
                <td>
                  {r.audio_filename}
                  <div className="muted small-text">
                    {r.duration_seconds != null ? `${r.duration_seconds.toFixed(1)}s` : '—'}
                    {r.audio_remote_url ? ' · remote audio' : ''}
                  </div>
                </td>
                <td>{r.grade}</td>
                <td>{r.gender}</td>
                <td>{r.source ?? '—'}</td>
                <td>
                  {r.imported ? (
                    <span className="badge submitted">imported</span>
                  ) : (
                    <span className="badge available">pending</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </>
  )
}
