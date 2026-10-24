import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppProvider, useApp } from './app/context'
import { CLIENT } from './edition'
import { LicenseProvider, useLicense } from './app/license'
import Setup from './pages/Setup'
import Recover from './pages/Recover'
import WhatsApp from './pages/WhatsApp'
import Layout from './app/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Patients from './pages/Patients'
import PatientDetail from './pages/PatientDetail'
import Appointments from './pages/Appointments'
import Queue from './pages/Queue'
import QueueBoard from './pages/QueueBoard'
import Opd from './pages/Opd'
import Consult from './pages/Consult'
import Billing from './pages/Billing'
import Pharmacy from './pages/Pharmacy'
import Lab from './pages/Lab'
import Website from './pages/Website'
import PublicSite from './pages/PublicSite'
import Marketplace from './pages/Marketplace'
import Settings from './pages/Settings'
import Reports from './pages/Reports'
import DataCenter from './pages/DataCenter'
import Ipd, { AdmissionPage } from './pages/Ipd'
import Ot, { OtCasePage } from './pages/Ot'
import Crm from './pages/Crm'
import Hr from './pages/Hr'
import Insurance from './pages/Insurance'
import AiStudio from './pages/AiStudio'

// Product website, signup and the vendor console exist only in the cloud build; the installed (client) build
// compiles these branches away, so none of that code ships to hospitals.
const Landing = CLIENT ? Gone : lazy(() => import('./pages/Landing'))
const Signup = CLIENT ? Gone : lazy(() => import('./pages/Signup'))
const PlatformLayout = CLIENT ? Gone : lazy(() => import('./pages/platform/PlatformLayout'))
const PlatformOverview = CLIENT ? Gone : lazy(() => import('./pages/platform/Overview'))
const Customers = CLIENT ? Gone : lazy(() => import('./pages/platform/Customers'))
const CustomerDetail = CLIENT ? Gone : lazy(() => import('./pages/platform/CustomerDetail'))
const Leads = CLIENT ? Gone : lazy(() => import('./pages/platform/Leads'))
const Plans = CLIENT ? Gone : lazy(() => import('./pages/platform/Plans'))
const Coupons = CLIENT ? Gone : lazy(() => import('./pages/platform/Coupons'))
const PlatformBranding = CLIENT ? Gone : lazy(() => import('./pages/platform/Branding'))
const Licenses = CLIENT ? Gone : lazy(() => import('./pages/platform/Licenses'))
const Releases = CLIENT ? Gone : lazy(() => import('./pages/platform/Releases'))

function Gone() {
  return <Navigate to="/app" replace />
}

/** Installed copy: until setup is finished every page leads to the setup wizard. */
function NeedsSetup({ children }: { children: JSX.Element }) {
  const { license } = useLicense()
  if (CLIENT && license && !license.setupDone) return <Navigate to="/setup" replace />
  return children
}

function Protected() {
  const { user } = useApp()
  const { license } = useLicense()
  if (CLIENT && license && !license.setupDone) return <Navigate to="/setup" replace />
  if (!user) return <Navigate to="/login" replace />
  if (CLIENT && user.role === 'SUPER_ADMIN') return <Navigate to="/login" replace />
  return user.role === 'SUPER_ADMIN' ? <Navigate to="/platform" replace /> : <Layout />
}

function PlatformOnly() {
  const { user } = useApp()
  if (!user) return <Navigate to="/login" replace />
  return user.role === 'SUPER_ADMIN' ? <PlatformLayout /> : <Navigate to="/app" replace />
}

export default function App() {
  return (
    <AppProvider>
      <LicenseProvider>
      <BrowserRouter>
        <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={CLIENT ? <NeedsSetup><Navigate to="/app" replace /></NeedsSetup> : <Landing />} />
          <Route path="/login" element={<NeedsSetup><Login /></NeedsSetup>} />
          {CLIENT && <Route path="/setup" element={<Setup />} />}
          {CLIENT && <Route path="/recover" element={<NeedsSetup><Recover /></NeedsSetup>} />}
          {!CLIENT && <Route path="/signup" element={<Signup />} />}
          <Route path="/site" element={<PublicSite />} />
          <Route path="/site/:slug" element={<PublicSite />} />
          <Route path="/display/queue" element={<QueueBoard />} />
          <Route path="/app" element={<Protected />}>
            <Route index element={<Dashboard />} />
            <Route path="patients" element={<Patients />} />
            <Route path="patients/:id" element={<PatientDetail />} />
            <Route path="appointments" element={<Appointments />} />
            <Route path="queue" element={<Queue />} />
            <Route path="opd" element={<Opd />} />
            <Route path="opd/:id" element={<Consult />} />
            <Route path="billing" element={<Billing />} />
            <Route path="reports" element={<Reports />} />
            <Route path="data" element={<DataCenter />} />
            <Route path="ipd" element={<Ipd />} />
            <Route path="ipd/:id" element={<AdmissionPage />} />
            <Route path="ot" element={<Ot />} />
            <Route path="ot/:id" element={<OtCasePage />} />
            <Route path="crm" element={<Crm />} />
            <Route path="hr" element={<Hr />} />
            <Route path="insurance" element={<Insurance />} />
            <Route path="ai" element={<AiStudio />} />
            <Route path="pharmacy" element={<Pharmacy />} />
            <Route path="whatsapp" element={<WhatsApp />} />
            <Route path="lab" element={<Lab />} />
            <Route path="website" element={<Website />} />
            <Route path="marketplace" element={<Marketplace />} />
            <Route path="settings" element={<Settings />} />
          </Route>
          {!CLIENT && <Route path="/platform" element={<PlatformOnly />}>
            <Route index element={<PlatformOverview />} />
            <Route path="customers" element={<Customers />} />
            <Route path="customers/:id" element={<CustomerDetail />} />
            <Route path="leads" element={<Leads />} />
            <Route path="plans" element={<Plans />} />
            <Route path="coupons" element={<Coupons />} />
            <Route path="branding" element={<PlatformBranding />} />
            <Route path="licenses" element={<Licenses />} />
            <Route path="releases" element={<Releases />} />
          </Route>}
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
      </LicenseProvider>
    </AppProvider>
  )
}
