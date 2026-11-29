import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { USE_DEMO_BACKEND } from '../api/client'
import { useAuth } from './AuthProvider'

/** Pages that call APIs only implemented in mockBackend (or not yet on the real server). */
const DEMO_ONLY = new Set(['/admin/upload', '/admin/kobo', '/admin/assignments', '/admin/layer-2-options'])

const ADMIN_LINKS = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/passages', label: 'Passages' },
  { to: '/admin/upload', label: 'Upload passage' },
  { to: '/admin/kobo', label: 'Kobo import' },
  { to: '/admin/ingest', label: 'Ingest audio' },
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/assignments', label: 'Assignments' },
  { to: '/admin/submissions', label: 'Submissions' },
  { to: '/admin/layer-2-options', label: 'Layer 2 options' },
  { to: '/admin/export', label: 'Export' },
]

const ANNOTATOR_LINKS = [{ to: '/queue', label: 'My queue', end: true }]

export function Layout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const links = (user?.role === 'admin' ? ADMIN_LINKS : ANNOTATOR_LINKS).filter(
    (l) => USE_DEMO_BACKEND || !DEMO_ONLY.has(l.to),
  )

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
