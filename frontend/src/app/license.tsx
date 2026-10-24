import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { Copy, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react'
import { api, LicenseState } from '../api'
import { CLIENT } from '../edition'
import { fmtDate, Modal } from './ui'

/**
 * License state of an installed copy. The cloud product never asks for a key (state stays null there).
 * The popup opens by itself when the license is missing, expired or invalid, and whenever the server refuses a change
 * because of the license (event "medflow:license", raised by api.ts on HTTP 402).
 */
type Ctx = { license: LicenseState | null; refresh: () => Promise<LicenseState | null>; openPopup: () => void }
const LicenseCtx = createContext<Ctx>({ license: null, refresh: async () => null, openPopup: () => {} })
export const useLicense = () => useContext(LicenseCtx)

const BLOCKED = ['MISSING', 'INVALID', 'EXPIRED', 'CLOCK_TAMPERED']

export function LicenseProvider({ children }: { children: ReactNode }) {
  const [license, setLicense] = useState<LicenseState | null>(null)
  const [ready, setReady] = useState(!CLIENT)
  const [popup, setPopup] = useState(false)
  const refresh = useCallback(async () => {
    if (!CLIENT) return null
    try { const s = await api.license.status(); setLicense(s); return s } catch { return null } finally { setReady(true) }
  }, [])
  useEffect(() => {
    if (!CLIENT) return
    refresh().then(s => { if (s && s.setupDone && BLOCKED.includes(s.status)) setPopup(true) })
    const onRefused = () => { refresh(); setPopup(true) }
    window.addEventListener('medflow:license', onRefused)
    const timer = window.setInterval(refresh, 10 * 60 * 1000)
    return () => { window.removeEventListener('medflow:license', onRefused); window.clearInterval(timer) }
  }, [refresh])
  if (!ready) return null
  return (
    <LicenseCtx.Provider value={{ license, refresh, openPopup: () => setPopup(true) }}>
      {children}
      {popup && license?.setupDone && <LicensePopup license={license} onClose={() => setPopup(false)} onApplied={s => { setLicense(s); setPopup(false) }} />}
    </LicenseCtx.Provider>
  )
}

export function InstallationId({ id }: { id?: string | null }) {
  const [copied, setCopied] = useState(false)
  if (!id) return null
  const copy = () => { navigator.clipboard?.writeText(id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <span className="muted">Installation ID</span>
      <b className="mono" data-no-translate style={{ fontSize: 16, letterSpacing: 1 }}>{id}</b>
      <button type="button" className="btn ghost sm" onClick={copy}><Copy size={14} /> {copied ? 'Copied' : 'Copy'}</button>
    </div>
  )
}

/** Paste a license key from MedFlow. Used by the setup wizard, the popup and Settings → License. */
export function LicenseKeyForm({ license, onApplied, submitLabel = 'Activate' }: { license: LicenseState | null; onApplied: (s: LicenseState) => void; submitLabel?: string }) {
  const [token, setToken] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true); setErr('')
    try { onApplied(await api.license.apply(token.trim())); setToken('') } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="stack" style={{ gap: 12 }}>
      <InstallationId id={license?.installationId} />
      <p className="small muted" style={{ margin: 0 }}>Send this installation ID to MedFlow. You'll get a license key for this installation; paste it below.</p>
      <label className="field">License key
        <textarea rows={4} value={token} onChange={e => setToken(e.target.value)} placeholder="MF1.…" className="mono" style={{ fontSize: 12 }} />
      </label>
      {err && <div className="alert bad">{err}</div>}
      <div><button type="button" className="btn" disabled={busy || token.trim().length < 20} onClick={submit}><KeyRound size={16} /> {busy ? 'Checking…' : submitLabel}</button></div>
    </div>
  )
}

const TITLES: Record<string, string> = {
  MISSING: 'Activate MedFlow', INVALID: 'License key not valid', EXPIRED: 'License expired',
  CLOCK_TAMPERED: 'Check the date and time', GRACE: 'License ended — grace period', EXPIRING: 'License ends soon',
}

export function LicensePopup({ license, onClose, onApplied }: { license: LicenseState; onClose: () => void; onApplied: (s: LicenseState) => void }) {
  return (
    <Modal title={TITLES[license.status] ?? 'License'} onClose={onClose}
      footer={<button className="btn ghost" onClick={onClose}>{license.writeAllowed ? 'Later' : 'Continue read-only'}</button>}>
      <div className="stack" style={{ gap: 14 }}>
        {license.message && <div className={'alert ' + (license.writeAllowed ? 'warn' : 'bad')}><ShieldAlert size={18} />{license.message}</div>}
        {!license.writeAllowed && <p className="small muted" style={{ margin: 0 }}>Until a valid key is entered you can view, print and export your records, but not add or change anything.</p>}
        <LicenseKeyForm license={license} onApplied={onApplied} />
      </div>
    </Modal>
  )
}

/** Strip above every screen when the license needs attention. */
export function LicenseBanner() {
  const { license, openPopup } = useLicense()
  if (!license || license.mode !== 'client' || license.status === 'VALID') return null
  return (
    <div className={'alert ' + (license.writeAllowed ? 'warn' : 'bad')} style={{ margin: '12px 24px 0', alignItems: 'center' }}>
      <ShieldAlert size={18} /><span style={{ flex: 1 }}>{license.message ?? 'License needs attention.'}</span>
      <button className="btn sm" onClick={openPopup}><KeyRound size={14} /> Enter license key</button>
    </div>
  )
}

/** Settings → License */
export function LicensePanel() {
  const { license, refresh } = useLicense()
  if (!license) return null
  const ok = license.writeAllowed
  const row = (k: string, v: ReactNode) => <div className="row" style={{ justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border)' }}><span className="muted">{k}</span><b>{v}</b></div>
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 16 }}>
      <div className="card" style={{ padding: 20 }}>
        <div className="row" style={{ gap: 10, marginBottom: 10 }}>
          {ok ? <ShieldCheck size={22} color="var(--ok)" /> : <ShieldAlert size={22} color="var(--bad)" />}
          <h3 style={{ margin: 0 }}>{ok ? 'License active' : 'License not active'}</h3>
        </div>
        {license.message && <div className={'alert ' + (ok ? 'warn' : 'bad')} style={{ marginBottom: 10 }}>{license.message}</div>}
        {row('Licensed to', <span data-no-translate>{license.customer ?? '—'}</span>)}
        {row('License', <span className="mono" data-no-translate>{license.lid ?? '—'}</span>)}
        {row('Type', license.type ?? '—')}
        {row('Edition', license.edition ?? '—')}
        {row('Users', `${license.seatsUsed} of ${license.seats || '—'}`)}
        {row('Valid until', license.validUntil ? fmtDate(license.validUntil) : '—')}
        {license.graceUntil && row('Grace period until', fmtDate(license.graceUntil))}
        {row('Modules', <span className="small" data-no-translate>{(license.modules ?? []).join(', ') || '—'}</span>)}
      </div>
      <div className="card" style={{ padding: 20 }}>
        <h3 style={{ marginTop: 0 }}>Renew or change license</h3>
        <LicenseKeyForm license={license} onApplied={() => { refresh().then(() => window.location.reload()) }} submitLabel="Apply key" />
      </div>
    </div>
  )
}
