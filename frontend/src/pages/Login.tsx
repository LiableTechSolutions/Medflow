import { FormEvent, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { CheckCircle2, ShieldCheck } from 'lucide-react'
import { useApp } from '../app/context'
import { LanguagePicker } from '../app/LanguagePicker'
import { CLIENT } from '../edition'
import { api } from '../api'
import { passwordProblem } from '../app/password'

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
  const { user, login, loginMfa, cfg, t } = useApp()
  const nav = useNavigate()
  const [email, setEmail] = useState(DEMO[0]?.email ?? '')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  // password → (two-step code) ; forgot → reset (code + new password)
  const [step, setStep] = useState<'password' | 'mfa' | 'forgot' | 'reset'>('password')
  const [mfaToken, setMfaToken] = useState('')
  const [code, setCode] = useState('')
  const [newPw, setNewPw] = useState('')
  if (user) return <Navigate to={user.role === 'SUPER_ADMIN' ? '/platform' : '/app'} replace />

  const go = (u: { role: string }) => nav(u.role === 'SUPER_ADMIN' ? '/platform' : '/app')
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f() } catch (ex) { setErr((ex as Error).message) } finally { setBusy(false) } }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (step === 'password') run(async () => {
      const r = await login(email, password)
      if ('mfaToken' in r) { setMfaToken(r.mfaToken); setCode(''); setStep('mfa') } else go(r)
    })
    else if (step === 'mfa') run(async () => go(await loginMfa(mfaToken, code)))
    else if (step === 'forgot') run(async () => { const r = await api.forgot(email); setInfo(r.message); setCode(''); setNewPw(''); setStep('reset') })
    else run(async () => {
      const problem = passwordProblem(newPw)
      if (problem) throw new Error(problem)
      await api.forgotReset(email, code, newPw)
      setInfo('Password changed — sign in with the new password.'); setPassword(''); setStep('password')
    })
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
        <div className="row small" style={{ opacity: .8 }}><ShieldCheck size={16} /> Encrypted sessions · Two-step login · Audit log</div>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <div><h1 style={{ fontSize: 26 }}>{step === 'mfa' ? 'Two-step login' : step === 'forgot' || step === 'reset' ? 'Reset your password' : t('login.welcome')}</h1>
            <p className="muted" style={{ margin: '6px 0 0' }}>{step === 'mfa' ? 'Enter the 6-digit code from your authenticator app, or one of your backup codes.'
              : step === 'forgot' ? 'Enter your email; we send a 6-digit code by email or SMS.' : step === 'reset' ? 'Enter the code you received and choose a new password.' : t('login.subtitle')}</p></div>
          {step === 'password' && <>
            <div style={{ alignSelf: 'flex-end' }}><LanguagePicker className="btn ghost sm" /></div>
            {DEMO.length > 0 && <div className="seg" style={{ flexWrap: 'wrap' }}>
              {DEMO.map(d => <button type="button" key={d.email} className={email === d.email ? 'active' : ''} onClick={() => setEmail(d.email)}>{d.label}</button>)}
            </div>}
            <label className="field">{t('login.email')}<input value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" autoFocus={CLIENT} /></label>
            <label className="field">{t('login.password')}<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" autoFocus={!CLIENT} /></label>
          </>}
          {step === 'mfa' && <label className="field">Code<input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="123456" /></label>}
          {step === 'forgot' && <label className="field">{t('login.email')}<input value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" autoFocus /></label>}
          {step === 'reset' && <>
            <label className="field">6-digit code<input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus /></label>
            <label className="field">New password<input type="password" value={newPw} onChange={e => setNewPw(e.target.value)} autoComplete="new-password" /></label>
          </>}
          {info && <div className="alert info">{info}</div>}
          {err && <div className="alert bad">{err}</div>}
          <button className="btn lg" disabled={busy}>{busy ? '…' : step === 'password' ? t('login.signIn') : step === 'mfa' ? 'Verify' : step === 'forgot' ? 'Send code' : 'Set new password'}</button>
          {step !== 'password' && <button type="button" className="btn ghost" onClick={() => { setStep('password'); setErr(''); setInfo('') }}>Back to sign in</button>}
          {step === 'password' && <p className="small muted" style={{ margin: 0 }}>
            <a href="#" onClick={e => { e.preventDefault(); setErr(''); setInfo(''); setStep('forgot') }}>Forgot password?</a>{' '}
            {CLIENT ? <>No email or SMS set up? Staff: ask your administrator. Administrator: <Link to="/recover">recover with a key from MedFlow</Link>.</>
              : <>Or ask your workspace administrator to reset it.</>}</p>}
          {!CLIENT && step === 'password' && <p className="small muted" style={{ margin: 0 }}>Demo accounts and password are listed in the project README.</p>}
        </form>
      </div>
    </div>
  )
}
