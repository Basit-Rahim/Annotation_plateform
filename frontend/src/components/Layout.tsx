import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from './AuthProvider'

const ADMIN_LINKS = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/passages', label: 'Passages' },
  { to: '/admin/kobo', label: 'Kobo import' },
  { to: '/admin/ingest', label: 'Ingest audio' },
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/assignments', label: 'Assignments' },
  { to: '/admin/submissions', label: 'Submissions' },
  { to: '/admin/update-requests', label: 'Update requests' },
  { to: '/admin/layer-2-options', label: 'Layer 2 options' },
  { to: '/admin/export', label: 'Export' },
]

const ANNOTATOR_LINKS = [{ to: '/queue', label: 'My queue', end: true }]

const POLL_MS = 30_000
/** Fired by the review page after an approve or reject, so the badge updates at once. */
export const UPDATE_REQUESTS_CHANGED = 'update-requests-changed'

/** Pending update requests, refreshed every 30s and on every page change. */
function usePendingUpdateRequests(enabled: boolean): number {
  const [count, setCount] = useState(0)
  const { pathname } = useLocation()
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const load = () =>
      api
        .pendingUpdateRequestCount()
        .then((r) => !cancelled && setCount(r.pending))
        .catch(() => undefined)
    void load()
    const timer = window.setInterval(load, POLL_MS)
    window.addEventListener(UPDATE_REQUESTS_CHANGED, load)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener(UPDATE_REQUESTS_CHANGED, load)
    }
  }, [enabled, pathname])
  return count
}

export function Layout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const links = user?.role === 'admin' ? ADMIN_LINKS : ANNOTATOR_LINKS
  const pending = usePendingUpdateRequests(user?.role === 'admin')

  async function onLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">Urdu Reading Annotation</div>
        <nav>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}>
              {l.label}
              {l.to === '/admin/update-requests' && pending > 0 && (
                <span className="nav-count" title={`${pending} waiting for review`}>
                  {pending}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="who">
          <div>{user?.email}</div>
          <div className="muted small-text">{user?.role}</div>
          <button onClick={onLogout}>Log out</button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  )
}
