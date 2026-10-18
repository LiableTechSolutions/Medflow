import { FormEvent, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { CheckCircle2, ShieldCheck } from 'lucide-react'
import { useApp } from '../app/context'
import { LanguagePicker } from '../app/LanguagePicker'
import { CLIENT } from '../edition'

// Demo sign-in shortcuts exist only in the cloud/demo build; installed copies have just the hospital's own users.
const DEMO = CLIENT ? [] : [
  { label: 'Admin', email: 'admin@medflow.local' },
  { label: 'Doctor', email: 'doctor@medflow.local' },
  { label: 'Front desk', email: 'desk@medflow.local' },
  { label: 'Pharmacist', email: 'pharmacy@medflow.local' },
  { label: 'Lab tech', email: 'lab@medflow.local' },
  { label: 'Super admin', email: 'superadmin@medflow.local' },
]

export default function Login() {
  const { user, login, cfg, t, locale, setLocale } = useApp()
  const nav = useNavigate()
  const [email, setEmail] = useState(DEMO[0]?.email ?? '')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (user) return <Navigate to={user.role === 'SUPER_ADMIN' ? '/platform' : '/app'} replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try { const u = await login(email, password); nav(u.role === 'SUPER_ADMIN' ? '/platform' : '/app') } catch (ex) { setErr((ex as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="login">
      <div className="login-art">
        <div className="row"><div className="logo" style={{ background: '#fff', color: 'var(--primary)' }}>{(cfg['brand.name'] ?? 'M')[0]}</div><b style={{ fontSize: 18 }}>{cfg['brand.name'] ?? 'MedFlow'}</b></div>
        <div>
          <h2>One platform for every clinic, hospital, lab and pharmacy.</h2>
          <ul>
            {['Switch on only the modules you need', 'Your brand, colors and website — no code', 'Live queues, EMR, billing, lab and pharmacy in one record', 'AI-assisted summaries and safety checks']
              .map(t => <li key={t}><CheckCircle2 size={18} />{t}</li>)}
          </ul>
        </div>
        <div className="row small" style={{ opacity: .8 }}><ShieldCheck size={16} /> Encrypted sessions · Audit-ready · FHIR-ready APIs</div>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <div><h1 style={{ fontSize: 26 }}>{t('login.welcome')}</h1><p className="muted" style={{ margin: '6px 0 0' }}>{t('login.subtitle')}</p></div>
          <div style={{ alignSelf: 'flex-end' }}><LanguagePicker className="btn ghost sm" /></div>
          {DEMO.length > 0 && <div className="seg" style={{ flexWrap: 'wrap' }}>
            {DEMO.map(d => <button type="button" key={d.email} className={email === d.email ? 'active' : ''} onClick={() => setEmail(d.email)}>{d.label}</button>)}
          </div>}
          <label className="field">{t('login.email')}<input value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" autoFocus={CLIENT} /></label>
          <label className="field">{t('login.password')}<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" autoFocus={!CLIENT} /></label>
          {err && <div className="alert bad">{err}</div>}
          <button className="btn lg" disabled={busy}>{busy ? '…' : t('login.signIn')}</button>
          {!CLIENT && <p className="small muted" style={{ margin: 0 }}>Demo accounts and password are listed in the project README.</p>}
          {CLIENT && <p className="small muted" style={{ margin: 0 }}>Forgot your password? Staff: ask your administrator to reset it. Administrator: <Link to="/recover">recover with a key from MedFlow</Link>.</p>}
          {!CLIENT && <p className="small muted" style={{ margin: 0 }}>Forgot your password? Ask your workspace administrator to reset it (Settings → Users). Administrators can ask another administrator or MedFlow support.</p>}
        </form>
      </div>
    </div>
  )
}
