import { Navigate, Route, Routes } from 'react-router-dom'
import { homeFor, useAuth } from './components/AuthProvider'
import { Layout } from './components/Layout'
import { RoleGuard } from './components/RoleGuard'
import { AdminDashboard } from './pages/AdminDashboard'
import { AnnotatorQueue } from './pages/AnnotatorQueue'
import { Assignments } from './pages/Assignments'
import { Export } from './pages/Export'
import { Ingest } from './pages/Ingest'
import { KoboImport } from './pages/KoboImport'
import { Layer1 } from './pages/Layer1'
import { Layer2 } from './pages/Layer2'
import { Layer2Options } from './pages/Layer2Options'
import { Login } from './pages/Login'
import { Passages } from './pages/Passages'
import { Submissions } from './pages/Submissions'
import { UpdateRequests } from './pages/UpdateRequests'
import { Users } from './pages/Users'

function Home() {
  const { user, loading } = useAuth()
  if (loading) return null
  return <Navigate to={user ? homeFor(user) : '/login'} replace />
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RoleGuard role="admin">
            <Layout />
          </RoleGuard>
        }
      >
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/admin/passages" element={<Passages />} />
        <Route path="/admin/kobo" element={<KoboImport />} />
        <Route path="/admin/ingest" element={<Ingest />} />
        <Route path="/admin/users" element={<Users />} />
        <Route path="/admin/assignments" element={<Assignments />} />
        <Route path="/admin/submissions" element={<Submissions />} />
        <Route path="/admin/update-requests" element={<UpdateRequests />} />
        <Route path="/admin/layer-2-options" element={<Layer2Options />} />
        <Route path="/admin/export" element={<Export />} />
      </Route>
      <Route
        element={
          <RoleGuard role="annotator">
            <Layout />
          </RoleGuard>
        }
      >
        <Route path="/queue" element={<AnnotatorQueue />} />
        <Route path="/annotate/layer-1/:taskId" element={<Layer1 />} />
        <Route path="/annotate/layer-2/:taskId" element={<Layer2 />} />
        <Route path="/annotate/layer-1/:taskId/edit" element={<Layer1 edit />} />
        <Route path="/annotate/layer-2/:taskId/edit" element={<Layer2 edit />} />
      </Route>
      <Route path="*" element={<Home />} />
    </Routes>
  )
}
