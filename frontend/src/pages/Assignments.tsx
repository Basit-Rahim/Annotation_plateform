import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errorMessage, resolveAudioUrl } from '../api/client'
import type { AssignableRecording, AssignmentScope, Layer, Passage, UserRow } from '../api/types'
import { Alert } from '../components/Alert'

export function Assignments() {
  const [annotators, setAnnotators] = useState<UserRow[]>([])
  const [passages, setPassages] = useState<Passage[]>([])
  const [recordings, setRecordings] = useState<AssignableRecording[]>([])
  const [annotatorId, setAnnotatorId] = useState('')
  const [layer, setLayer] = useState<Layer | 'both'>('both')
  const [scope, setScope] = useState<AssignmentScope>('all')
  const [selectedPassages, setSelectedPassages] = useState<string[]>([])
  const [selectedRecordings, setSelectedRecordings] = useState<string[]>([])
  const [listeningId, setListeningId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [users, passageList, recordingList] = await Promise.all([
        api.users(),
        api.passages(),
        api.assignableRecordings(),
      ])
      const activeAnnotators = users.filter((u) => u.role === 'annotator' && u.is_active)
      setAnnotators(activeAnnotators)
      setPassages(passageList)
      setRecordings(recordingList)
      setAnnotatorId((current) => current || activeAnnotators[0]?.id || '')
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const selectedAnnotator = useMemo(
    () => annotators.find((a) => a.id === annotatorId) ?? null,
    [annotators, annotatorId],
  )

  const canAssign = useMemo(() => {
    if (!annotatorId || busy) return false
    if (scope === 'passages') return selectedPassages.length > 0
    if (scope === 'recordings') return selectedRecordings.length > 0
    return true
  }, [annotatorId, busy, scope, selectedPassages.length, selectedRecordings.length])

  const assignHint = useMemo(() => {
    if (!annotatorId) return 'Select an annotator first'
    if (scope === 'passages' && selectedPassages.length === 0) return 'Select at least one passage'
    if (scope === 'recordings' && selectedRecordings.length === 0) return 'Select at least one recording'
    if (scope === 'recordings') return `${selectedRecordings.length} recording(s) selected`
    if (scope === 'passages') return `${selectedPassages.length} passage(s) selected`
    return 'All recordings will be assigned'
  }, [annotatorId, scope, selectedPassages.length, selectedRecordings.length])

  function togglePassage(code: string) {
    setSelectedPassages((all) => (all.includes(code) ? all.filter((c) => c !== code) : [...all, code]))
  }

  function toggleRecording(id: string) {
    setSelectedRecordings((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]))
  }

  function selectAllRecordings() {
    setSelectedRecordings(recordings.map((r) => r.id))
  }

  async function run(action: 'assign' | 'unassign') {
    if (!annotatorId) {
      setError('Select an annotator')
      return
    }
    if (scope === 'passages' && selectedPassages.length === 0) {
      setError('Select at least one passage')
      return
    }
    if (scope === 'recordings' && selectedRecordings.length === 0) {
      setError('Select at least one recording')
      return
    }
    setBusy(true)
    setError(null)
    setSuccess(null)
    try {
      const body = {
        annotator_id: annotatorId,
        layer,
        scope,
        passage_codes: scope === 'passages' ? selectedPassages : undefined,
        recording_ids: scope === 'recordings' ? selectedRecordings : undefined,
      }
      const result = action === 'assign' ? await api.assignTasks(body) : await api.unassignTasks(body)
      const verb = action === 'assign' ? 'Assigned' : 'Unassigned'
      setSuccess(`${verb} ${result.assigned} task(s)${result.skipped ? ` · skipped ${result.skipped}` : ''}.`)
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function ActionButtons() {
    return (
      <div className="assign-actions">
        <button className="primary" disabled={!canAssign} onClick={() => void run('assign')}>
          {busy ? 'Working…' : 'Assign'}
        </button>
        <button disabled={!canAssign} onClick={() => void run('unassign')}>
          Unassign
        </button>
        <span className="muted small-text">{assignHint}</span>
      </div>
    )
  }

  return (
    <>
      <h1>Assignments</h1>
      <p className="muted">
        Assign all recordings, a subset of passages, or specific audio files to an annotator. Choosing a passage
        assigns every recording for that passage (for the selected layer). The same passage or recording can be
        given to several annotators at once — assigning someone new does not replace people who already have it.
        Annotators only receive tasks you assign here.
      </p>
      <Alert kind="error">{error}</Alert>
      <Alert kind="success">{success}</Alert>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Assign to annotator</h2>
        <div className="form-grid">
          <label className="field">
            Annotator
            <select required value={annotatorId} onChange={(e) => setAnnotatorId(e.target.value)}>
              {annotators.length === 0 && (
                <option value="">No active annotators — create one under Users</option>
              )}
              {annotators.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                  {!a.can_layer_1 ? ' (no L1)' : ''}
                  {!a.can_layer_2 ? ' (no L2)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Layer
            <select value={layer} onChange={(e) => setLayer(e.target.value as Layer | 'both')}>
              <option value="both">Both layers</option>
              <option value="layer_1">Layer 1 only</option>
              <option value="layer_2">Layer 2 only</option>
            </select>
          </label>
          <label className="field">
            Scope
            <select
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as AssignmentScope)
                setError(null)
              }}
            >
              <option value="all">All recordings</option>
              <option value="passages">Subset of passages</option>
              <option value="recordings">Specific recordings</option>
            </select>
          </label>
        </div>

        {selectedAnnotator && (
          <p className="muted small-text" style={{ marginTop: '0.75rem' }}>
            Selected: {selectedAnnotator.email} · Layer 1 {selectedAnnotator.can_layer_1 ? 'yes' : 'no'} · Layer 2{' '}
            {selectedAnnotator.can_layer_2 ? 'yes' : 'no'}
          </p>
        )}

        {scope === 'passages' && (
          <div style={{ marginTop: '1rem' }}>
            <h2>Passages</h2>
            {passages.length === 0 ? (
              <p className="muted">No passages yet.</p>
            ) : (
              <div className="row">
                {passages.map((p) => (
                  <label key={p.id} className="check">
                    <input
                      type="checkbox"
                      checked={selectedPassages.includes(p.code)}
                      onChange={() => togglePassage(p.code)}
                    />
                    {p.code} — {p.title}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {scope === 'recordings' && (
          <div style={{ marginTop: '1rem' }}>
            <div className="row" style={{ alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Select recordings</h2>
              <button type="button" className="small" onClick={selectAllRecordings}>
                Select all
              </button>
              <button type="button" className="small" onClick={() => setSelectedRecordings([])}>
                Clear
              </button>
            </div>
            <p className="muted small-text">Tick the audio files, then press Assign.</p>
            {recordings.length === 0 ? (
              <p className="muted">No recordings yet.</p>
            ) : (
              <div className="scroll-x"><table className="data" style={{ marginTop: '0.75rem' }}>
                <thead>
                  <tr>
                    <th />
                    <th>File</th>
                    <th>Passage</th>
                    <th>L1 assignees</th>
                    <th>L2 assignees</th>
                  </tr>
                </thead>
                <tbody>
                  {recordings.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.source_ref}`}
                          checked={selectedRecordings.includes(r.id)}
                          onChange={() => toggleRecording(r.id)}
                        />
                      </td>
                      <td>{r.source_ref}</td>
                      <td>{r.passage_code}</td>
                      <td className="muted small-text">{r.layer_1_assigned_to.join(', ') || '—'}</td>
                      <td className="muted small-text">{r.layer_2_assigned_to.join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        )}
      </div>

      <div className="assign-sticky">
        <ActionButtons />
      </div>

      <div className="panel" style={{ marginTop: '1.25rem' }}>
        <h2 style={{ marginTop: 0 }}>Recordings ({recordings.length})</h2>
        <p className="muted small-text">
          Listen to audio and see current Layer 1 / Layer 2 assignment status. To assign specific files, set Scope to
          “Specific recordings” above.
        </p>
        {recordings.length === 0 ? (
          <p className="muted">No active recordings yet. Import from Kobo or ingest audio first.</p>
        ) : (
          <div className="scroll-x"><table className="data">
            <thead>
              <tr>
                <th>File</th>
                <th>Passage</th>
                <th>Grade</th>
                <th>L1</th>
                <th>L2</th>
                <th>Assigned L1</th>
                <th>Assigned L2</th>
                <th>Audio</th>
              </tr>
            </thead>
            <tbody>
              {recordings.map((r) => (
                <tr key={r.id}>
                  <td>{r.source_ref}</td>
                  <td>{r.passage_code}</td>
                  <td>{r.grade}</td>
                  <td>{r.layer_1_status ?? '—'}</td>
                  <td>{r.layer_2_status ?? '—'}</td>
                  <td className="muted small-text">{r.layer_1_assigned_to.join(', ') || '—'}</td>
                  <td className="muted small-text">{r.layer_2_assigned_to.join(', ') || '—'}</td>
                  <td>
                    {listeningId === r.id ? (
                      <div style={{ minWidth: '14rem' }}>
                        <audio
                          controls
                          autoPlay
                          src={resolveAudioUrl(r.audio_url)}
                          style={{ width: '100%', height: '2rem' }}
                          onEnded={() => setListeningId(null)}
                        />
                        <button type="button" className="small" style={{ marginTop: '0.25rem' }} onClick={() => setListeningId(null)}>
                          Close
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="small" onClick={() => setListeningId(r.id)}>
                        Listen
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  )
}
