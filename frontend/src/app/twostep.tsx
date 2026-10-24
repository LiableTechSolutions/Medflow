import { useEffect, useState } from 'react'
import { Copy, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { useApp } from './context'
import { Qr } from './extras'
import { Modal } from './ui'

/** Top bar → Two-step login: set up with an authenticator app (QR), get backup codes, or switch it off. */
export function TwoStepModal({ onClose }: { onClose: () => void }) {
  const { toast } = useApp()
  const [status, setStatus] = useState<{ enabled: boolean; backupCodesLeft: number } | null>(null)
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.mfaStatus().then(setStatus) }, [])
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f() } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) } }
  if (!status) return null
  return (
    <Modal title="Two-step login" onClose={onClose}>
      <div className="stack" style={{ gap: 12 }}>
        {codes ? <>
          <div className="alert info"><ShieldCheck size={18} /> Two-step login is on. Keep these 8 backup codes somewhere safe (each works once, if your phone is lost):</div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }} data-no-translate>{codes.map(c => <code key={c} style={{ fontSize: 15 }}>{c}</code>)}</div>
          <div className="row"><button className="btn sm secondary" onClick={() => navigator.clipboard?.writeText(codes.join('\n')).then(() => toast('Copied'))}><Copy size={13} /> Copy codes</button>
            <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={onClose}>Done</button></div>
        </> : status.enabled ? <>
          <div className="alert info"><ShieldCheck size={18} /> On. Each sign-in asks for the code from your authenticator app. Backup codes left: {status.backupCodesLeft}.</div>
          <label className="field">To switch it off, enter a code from the app<input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" placeholder="123456" /></label>
          <div><button className="btn secondary" disabled={busy || code.length < 6} onClick={() => run(async () => { await api.mfaDisable(code); toast('Two-step login switched off'); onClose() })}>Switch off</button></div>
        </> : !setup ? <>
          <p style={{ margin: 0 }}>Protect your account: after your password, MedFlow also asks for a 6-digit code from an app on your phone (Google Authenticator, Microsoft Authenticator or similar). Works without internet.</p>
          <div><button className="btn" disabled={busy} onClick={() => run(async () => { setSetup(await api.mfaSetup()) })}><ShieldCheck size={16} /> Set up</button></div>
        </> : <>
          <div className="small">1. In the authenticator app, add an account and scan this QR code:</div>
          <div style={{ alignSelf: 'center' }}><Qr text={setup.uri} size={200} /></div>
          <div className="small muted">Can't scan? Enter this key: <code data-no-translate style={{ wordBreak: 'break-all' }}>{setup.secret}</code></div>
          <label className="field">2. Enter the 6-digit code it shows<input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoFocus placeholder="123456" /></label>
          <div><button className="btn" disabled={busy || code.length < 6} onClick={() => run(async () => { const r = await api.mfaEnable(code); setCodes(r.backupCodes) })}>Switch on</button></div>
        </>}
      </div>
    </Modal>
  )
}
