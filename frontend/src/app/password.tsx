import { useState } from 'react'
import { Copy, KeyRound, LogOut, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { Modal } from './ui'

/** Same rule as the server: at least 8 characters, letters and numbers. */
export function passwordProblem(pw: string, confirm?: string) {
  if (pw.length < 8) return 'At least 8 characters'
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use letters and numbers'
  if (confirm !== undefined && confirm !== pw) return "Passwords don't match"
  return null
}

function PasswordFields({ current, onSubmit, submitLabel, busy, err }: {
  current: boolean; onSubmit: (cur: string, next: string) => void; submitLabel: string; busy: boolean; err: string
}) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const problem = next ? passwordProblem(next, again || undefined) : null
  const ok = (!current || cur.length > 0) && !passwordProblem(next, again)
  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); if (ok) onSubmit(cur, next) }}>
      {current && <label className="field">Current password<input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" autoFocus /></label>}
      <label className="field">New password<input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" autoFocus={!current} /></label>
      <label className="field">Confirm new password<input type="password" value={again} onChange={e => setAgain(e.target.value)} autoComplete="new-password" /></label>
      <div className="small muted">At least 8 characters, with letters and numbers.</div>
      {problem && <div className="small" style={{ color: 'var(--bad)' }}>{problem}</div>}
      {err && <div className="alert bad">{err}</div>}
      <div><button className="btn" disabled={!ok || busy}><KeyRound size={16} /> {busy ? 'Saving…' : submitLabel}</button></div>
    </form>
  )
}

/** Shown instead of the app after a password reset, until the user picks their own password. */
export function ForcedPasswordChange({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (cur: string, next: string) => {
    setBusy(true); setErr('')
    try { await api.changePassword(cur, next); onDone() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)', padding: 16 }}>
      <div className="card" style={{ width: '100%', maxWidth: 420, padding: 24 }}>
        <div className="row" style={{ gap: 10, marginBottom: 6 }}><ShieldCheck size={22} color="var(--primary)" /><h2 style={{ margin: 0, fontSize: 20 }}>Choose your own password</h2></div>
        <p className="muted small" style={{ marginTop: 0 }}>You signed in with a temporary password. Set a new one only you know to continue.</p>
        <PasswordFields current submitLabel="Save and continue" busy={busy} err={err} onSubmit={submit} />
        <button className="btn ghost sm" style={{ marginTop: 12 }} onClick={onSignOut}><LogOut size={14} /> Sign out</button>
      </div>
    </div>
  )
}

/** Top bar → Change password. */
export function ChangePasswordModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (cur: string, next: string) => {
    setBusy(true); setErr('')
    try { await api.changePassword(cur, next); onChanged() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title="Change password" onClose={onClose}>
      <PasswordFields current submitLabel="Change password" busy={busy} err={err} onSubmit={submit} />
    </Modal>
  )
}

/** Shows a temporary password once (after creating or resetting a user). */
export function TempPasswordModal({ title, email, password, onClose }: { title: string; email: string; password: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<button className="btn" onClick={onClose}>Done</button>}>
      <div className="stack">
        <div className="alert info"><KeyRound size={18} /><div>Give these to the user. The password is shown only once, and they must choose their own at first sign-in.</div></div>
        {[['Email', email], ['Temporary password', password]].map(([k, v]) => (
          <div className="row" key={k}><span className="muted small" style={{ width: 140 }}>{k}</span><b style={{ flex: 1, fontFamily: 'monospace', fontSize: 15 }} data-no-translate>{v}</b>
            <button className="icon-btn" title="Copy" onClick={() => navigator.clipboard?.writeText(v)}><Copy size={15} /></button></div>
        ))}
      </div>
    </Modal>
  )
}
