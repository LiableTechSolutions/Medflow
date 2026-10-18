import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { useApp } from '../app/context'
import { LicenseKeyForm, useLicense } from '../app/license'

const STEPS = ['License', 'Hospital', 'Administrator']

/** First run of an installed copy: license key → hospital details → the hospital's own administrator. */
export default function Setup() {
  const { license, refresh } = useLicense()
  const { login } = useApp()
  const nav = useNavigate()
  const [step, setStep] = useState(license?.writeAllowed ? 1 : 0)
  const [f, setF] = useState({ hospitalName: '', city: '', phone: '', adminName: '', adminEmail: '', adminPassword: '', confirm: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (!license) return null
  if (license.setupDone) return <Navigate to="/login" replace />
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  const canNext = step === 0 ? license.writeAllowed
    : step === 1 ? f.hospitalName.trim().length >= 2
      : f.adminName.trim().length >= 2 && f.adminEmail.includes('@') && f.adminPassword.length >= 8 && f.adminPassword === f.confirm

  const finish = async () => {
    setBusy(true); setErr('')
    try {
      await api.license.setup({ hospitalName: f.hospitalName, city: f.city, phone: f.phone, adminName: f.adminName, adminEmail: f.adminEmail, adminPassword: f.adminPassword })
      await refresh()
      await login(f.adminEmail, f.adminPassword)
      nav('/app?welcome=1', { replace: true })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="login">
      <div className="login-art">
        <div className="row"><div className="logo" style={{ background: '#fff', color: 'var(--primary)' }}>M</div><b style={{ fontSize: 18 }}>MedFlow</b></div>
        <div>
          <h2>Welcome. Let's set up your hospital.</h2>
          <ul>
            {['Activate this installation with your license key', 'Enter your hospital details', 'Create your administrator login — only you hold it', 'Then add your doctors, staff and their logins']
              .map(s => <li key={s}><CheckCircle2 size={18} />{s}</li>)}
          </ul>
        </div>
        <div className="row small" style={{ opacity: .8 }}><ShieldCheck size={16} /> Your data stays on this computer · Daily automatic backups</div>
      </div>
      <div className="login-form">
        <form onSubmit={e => { e.preventDefault(); if (!canNext) return; if (step < 2) setStep(step + 1); else finish() }} style={{ maxWidth: 460 }}>
          <div className="row" style={{ gap: 14 }}>
            {STEPS.map((s, i) => (
              <div key={s} className="row" style={{ gap: 6 }}>
                <div style={{ width: 24, height: 24, borderRadius: 99, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700,
                  background: i <= step ? 'var(--primary)' : 'var(--border)', color: i <= step ? '#fff' : 'var(--muted)' }}>{i < step ? <Check size={14} /> : i + 1}</div>
                <span className={'small ' + (i === step ? 'bold' : 'muted')}>{s}</span>
              </div>
            ))}
          </div>

          {step === 0 && <>
            <div><h1 style={{ fontSize: 24 }}>Activate MedFlow</h1><p className="muted" style={{ margin: '6px 0 0' }}>A license key from MedFlow unlocks this installation.</p></div>
            {license.writeAllowed
              ? <div className="alert info"><ShieldCheck size={18} />License active{license.customer ? ` for ${license.customer}` : ''}{license.validUntil ? ` until ${license.validUntil}` : ''}.</div>
              : <LicenseKeyForm license={license} onApplied={async () => { await refresh(); setStep(1) }} />}
          </>}

          {step === 1 && <>
            <div><h1 style={{ fontSize: 24 }}>Your hospital</h1><p className="muted" style={{ margin: '6px 0 0' }}>Shown on screens, prints and your website. You can change it later in Settings.</p></div>
            <label className="field">Hospital / clinic name<input value={f.hospitalName} onChange={set('hospitalName')} autoFocus /></label>
            <label className="field">City<input value={f.city} onChange={set('city')} /></label>
            <label className="field">Phone<input value={f.phone} onChange={set('phone')} inputMode="tel" /></label>
          </>}

          {step === 2 && <>
            <div><h1 style={{ fontSize: 24 }}>Administrator login</h1><p className="muted" style={{ margin: '6px 0 0' }}>The administrator adds users, roles and settings. Keep this password safe.</p></div>
            <label className="field">Full name<input value={f.adminName} onChange={set('adminName')} autoFocus /></label>
            <label className="field">Email (used to sign in)<input value={f.adminEmail} onChange={set('adminEmail')} autoComplete="username" /></label>
            <label className="field">Password (at least 8 characters)<input type="password" value={f.adminPassword} onChange={set('adminPassword')} autoComplete="new-password" /></label>
            <label className="field">Confirm password<input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" /></label>
            {f.confirm && f.confirm !== f.adminPassword && <div className="small" style={{ color: 'var(--bad)' }}>Passwords don't match</div>}
          </>}

          {err && <div className="alert bad">{err}</div>}
          <div className="row" style={{ justifyContent: 'space-between' }}>
            {step > 0 ? <button type="button" className="btn secondary" onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Back</button> : <span />}
            {(step > 0 || license.writeAllowed) && <button className="btn" disabled={!canNext || busy}>
              {busy ? <><Loader2 size={16} className="spin" /> Setting up…</> : step < 2 ? <>Continue <ArrowRight size={16} /></> : <>Finish setup <ArrowRight size={16} /></>}
            </button>}
          </div>
        </form>
      </div>
    </div>
  )
}
