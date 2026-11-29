import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, errorMessage, USE_DEMO_BACKEND } from '../api/client'
import { DEFAULT_ERROR_TAGS, type ErrorTag } from '../api/types'
import { Alert } from '../components/Alert'

type CountsChoice = 'error' | 'correct' | 'either'

function countsLabel(v: boolean | null): string {
  if (v === true) return 'Error'
  if (v === false) return 'Correct'
  return 'Either'
}

function toCounts(choice: CountsChoice): boolean | null {
  if (choice === 'error') return true
  if (choice === 'correct') return false
  return null
}

export function Layer2Options() {
  const [tags, setTags] = useState<ErrorTag[]>([])
  const [code, setCode] = useState('')
  const [label, setLabel] = useState('')
  const [counts, setCounts] = useState<CountsChoice>('error')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [editable, setEditable] = useState(USE_DEMO_BACKEND)

  useEffect(() => {
    api
      .errorTags()
      .then((list) => {
        setTags(list)
        setEditable(USE_DEMO_BACKEND)
      })
      .catch(() => {
        setTags(DEFAULT_ERROR_TAGS)
        setEditable(false)
        setError(null)
      })
  }, [])

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccess(null)
    try {
      const created = await api.createErrorTag({
        code,
        label,
        countsAsError: toCounts(counts),
      })
      setTags((all) => [...all, created])
      setSuccess(`Added ${created.code} — ${created.label}`)
      setCode('')
      setLabel('')
      setCounts('error')
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        setEditable(false)
        setError('This server uses the fixed Annex E.1 tag list; adding custom tags is not enabled yet.')
      } else {
        setError(errorMessage(err))
      }
    }
  }

  async function onRemove(tag: ErrorTag) {
    if (!window.confirm(`Remove ${tag.code} — ${tag.label} from the Layer 2 dropdown?`)) return
    setError(null)
    setSuccess(null)
    try {
      await api.deleteErrorTag(tag.code)
      setTags((all) => all.filter((t) => t.code !== tag.code))
      setSuccess(`Removed ${tag.code}.`)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        setEditable(false)
        setError('This server uses the fixed Annex E.1 tag list; removing tags is not enabled yet.')
      } else {
        setError(errorMessage(err))
      }
    }
  }

  return (
    <>
      <h1>Layer 2 options</h1>
      <p className="muted">
        These choices appear in the error-tag dropdown for Layer 2 annotators.
        {editable
          ? ' Add a new option or remove one that is no longer needed.'
          : ' On this server the Annex E.1 list is fixed (read-only).'}
      </p>
      <Alert kind="error">{error}</Alert>
      <Alert kind="success">{success}</Alert>

      {editable && (
        <form className="panel" onSubmit={onCreate}>
          <h2 style={{ marginTop: 0 }}>Add option</h2>
          <div className="form-grid">
            <label className="field">
              Code
              <input
                required
                maxLength={12}
                placeholder="e.g. SKIP"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </label>
            <label className="field">
              Label
              <input required placeholder="e.g. Skipped word" value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className="field">
              Counts as
              <select value={counts} onChange={(e) => setCounts(e.target.value as CountsChoice)}>
                <option value="error">Error</option>
                <option value="correct">Correct</option>
                <option value="either">Either (does not force chip)</option>
              </select>
            </label>
          </div>
          <div className="row" style={{ marginTop: '0.75rem' }}>
            <button className="primary" type="submit">
              Add to dropdown
            </button>
          </div>
        </form>
      )}

      <h2>Current dropdown options</h2>
      {tags.length === 0 ? (
        <p className="muted">No options configured.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th>Code</th>
              <th>Label</th>
              <th>Counts as</th>
              {editable && <th />}
            </tr>
          </thead>
          <tbody>
            {tags.map((tag) => (
              <tr key={tag.code}>
                <td>
                  <code>{tag.code}</code>
                </td>
                <td>{tag.label}</td>
                <td>{countsLabel(tag.countsAsError)}</td>
                {editable && (
                  <td>
                    <button
                      className="small danger"
                      disabled={tag.code === 'INS'}
                      title={tag.code === 'INS' ? 'INS is used by insertion slots and cannot be removed' : 'Remove option'}
                      onClick={() => onRemove(tag)}
                    >
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}
