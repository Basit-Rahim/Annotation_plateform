import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './AuthProvider'

const ADMIN_LINKS = [
  { to: '/admin', label: 'Dashboard', end: true },
  { to: '/admin/passages', label: 'Passages' },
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
  const location = useLocation()
  const [navOpen, setNavOpen] = useState(false)
  const links = user?.role === 'admin' ? ADMIN_LINKS : ANNOTATOR_LINKS

  useEffect(() => {
    setNavOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!navOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setNavOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  async function onLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className={`shell ${navOpen ? 'nav-open' : ''}`}>
      <header className="mobile-bar">
        <button
          type="button"
          className="menu-btn"
          aria-label={navOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={navOpen}
          aria-controls="app-nav"
          onClick={() => setNavOpen((open) => !open)}
        >
          {navOpen ? '✕' : '☰'}
        </button>
        <div className="brand">Urdu Reading Annotation</div>
      </header>
      {navOpen && (
        <button type="button" className="nav-backdrop" aria-label="Close menu" onClick={() => setNavOpen(false)} />
      )}
      <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
        <div className="brand">Urdu Reading Annotation</div>
        <nav id="app-nav">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} onClick={() => setNavOpen(false)}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="who">
          <div className="who-email">{user?.email}</div>
          <div className="muted small-text">{user?.role}</div>
          <button type="button" onClick={onLogout}>Log out</button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  )
}
