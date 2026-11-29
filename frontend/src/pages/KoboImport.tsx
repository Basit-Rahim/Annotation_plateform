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
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      const result = await api.koboImport(selected)
      setSelected([])
      await load()
      setSuccess(
        `Imported ${result.imported} · skipped ${result.skipped} · passages ${result.passages_created} · recordings ${result.recordings_created} · tasks ${result.tasks_created}.`,
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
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
        <button className="small" type="button" onClick={selectVisiblePending}>
          Select pending
        </button>
        <button className="small" type="button" onClick={() => setSelected([])}>
          Clear selection
        </button>
        <span className="muted small-text">{selected.length} selected · {visible.length} shown</span>
        <div className="spacer" />
        <button className="primary" disabled={busy || selected.length === 0} onClick={() => void importSelected()}>
          Import & save locally
        </button>
      </div>

      {visible.length === 0 ? (
        <p className="muted">No submissions yet. Configure Kobo and sync, or switch to mock feed.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th />
              <th>Submitted</th>
              <th>Passage</th>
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
                  <b>{r.passage_code}</b>
                  <div className="muted small-text">{r.passage_title}</div>
                  <div className="urdu" style={{ fontSize: 16, lineHeight: 1.8 }} dir="rtl">
                    {r.urdu_text}
                  </div>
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
        </table>
      )}
    </>
  )
}
