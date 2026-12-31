import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import StudioLogin from './pages/StudioLogin.jsx';
import StudioDashboard from './pages/StudioDashboard.jsx';
import CollectionPage from './pages/CollectionPage.jsx';
import StudioDriveSettings from './pages/StudioDriveSettings.jsx';
import NotFound from './pages/NotFound.jsx';

function Loader() { return <div className="flex min-h-screen items-center justify-center bg-[#faf9f7] text-sm text-stone-500">Loading Wedding Studio CRM…</div>; }
function Protected({ children }) { const { status } = useAuth(); if (status === 'loading') return <Loader/>; return status === 'authenticated' ? children : <Navigate to="/login" replace/>; }
function Home() { const { status } = useAuth(); return status === 'loading' ? <Loader/> : <Navigate to={status === 'authenticated' ? '/dashboard' : '/login'} replace/>; }
export default function App() { return <Routes>
  <Route path="/" element={<Home/>}/><Route path="/login" element={<StudioLogin/>}/>
  <Route path="/dashboard" element={<Protected><StudioDashboard/></Protected>}/>
  <Route path="/clients" element={<Protected><CollectionPage type="clients"/></Protected>}/>
  <Route path="/leads" element={<Protected><CollectionPage type="leads"/></Protected>}/>
  <Route path="/your-data" element={<Protected><StudioDriveSettings/></Protected>}/>
  <Route path="/settings/google-drive" element={<Navigate to="/your-data" replace/>}/>
  <Route path="*" element={<NotFound/>}/>
</Routes>; }
