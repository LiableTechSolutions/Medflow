import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, Copy, KeyRound, ShieldCheck } from 'lucide-react'
import { api, RecoveryRequest } from '../api'
import { passwordProblem } from '../app/password'

/**
 * Installed copy: the administrator forgot their password. Shows the installation ID and a one-time request code to
 * send to MedFlow; the recovery key MedFlow sends back sets a new administrator password. Works offline.
 */
export default function Recover() {
  const [r, setR] = useState<RecoveryRequest | null>(null)
  const [err, setErr] = useState('')
  const [key, setKey] = useState('')
  const [userId, setUserId] = useState<number | ''>('')
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => {
    api.recovery.request().then(x => { setR(x); if (x.admins.length === 1) setUserId(x.admins[0].id) }).catch(e => setErr((e as Error).message))
  }, [])
  const problem = pw ? passwordProblem(pw, again || undefined) : null
  const ok = key.trim().startsWith('MFR1.') && userId !== '' && !passwordProblem(pw, again)
  const apply = async () => {
    setBusy(true); setErr('')
    try { const x = await api.recovery.apply(key.trim(), Number(userId), pw); setDone(x.email) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const copy = (v: string) => navigator.clipboard?.writeText(v).catch(() => {})

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)', padding: 16 }}>
      <div className="card" style={{ width: '100%', maxWidth: 560, padding: 24 }}>
        <Link to="/login" className="small"><ArrowLeft size={14} /> Back to sign in</Link>
        <div className="row" style={{ gap: 10, margin: '12px 0 4px' }}><ShieldCheck size={22} color="var(--primary)" /><h2 style={{ margin: 0, fontSize: 20 }}>Administrator password recovery</h2></div>
        {done ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="alert info"><CheckCircle2 size={18} /> The password for {done} has been changed. Sign in with the new password.</div>
            <Link to="/login" className="btn" style={{ alignSelf: 'flex-start' }}>Go to sign in</Link>
          </div>
        ) : (
          <div className="stack" style={{ gap: 14 }}>
            <p className="small muted" style={{ margin: 0 }}>Staff members: ask your hospital administrator to reset your password (Settings → Users).
              Administrators: if another administrator can sign in, ask them. Otherwise send these two codes to MedFlow support — they'll send you a recovery key.</p>
            {r && (
              <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
                {[['Installation ID', r.installationId], ['Request code', r.requestCode]].map(([k, v]) => (
                  <div className="row" key={k} style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                    <span className="muted">{k}</span>
                    <span className="row" style={{ gap: 6 }}><b style={{ fontFamily: 'monospace', fontSize: 17, letterSpacing: 1 }} data-no-translate>{v}</b>
                      <button className="icon-btn" title="Copy" onClick={() => copy(v)}><Copy size={14} /></button></span>
                  </div>))}
                <div className="small muted" style={{ marginTop: 6 }}>The request code stays the same for 7 days or until it is used. A recovery key works once, for 24 hours.</div>
              </div>
            )}
            <label className="field">Recovery key from MedFlow<textarea rows={3} value={key} onChange={e => setKey(e.target.value)} placeholder="MFR1.…" style={{ fontFamily: 'monospace', fontSize: 12 }} /></label>
            {r && <label className="field">Administrator account
              <select value={userId} onChange={e => setUserId(e.target.value ? Number(e.target.value) : '')}>
                <option value="">Choose…</option>
                {r.admins.map(a => <option key={a.id} value={a.id}>{a.name} ({a.email})</option>)}
              </select></label>}
            <label className="field">New password<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></label>
            <label className="field">Confirm new password<input type="password" value={again} onChange={e => setAgain(e.target.value)} autoComplete="new-password" /></label>
            {problem && <div className="small" style={{ color: 'var(--bad)' }}>{problem}</div>}
            {err && <div className="alert bad">{err}</div>}
            <div><button className="btn" disabled={!ok || busy} onClick={apply}><KeyRound size={16} /> {busy ? 'Checking…' : 'Set new password'}</button></div>
          </div>
        )}
      </div>
    </div>
  )
}
