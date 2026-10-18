import { useEffect, useState } from 'react'
import { Copy, KeyRound, Plus, ShieldCheck } from 'lucide-react'
import { api, IssuedLicense, IssueLicenseInput } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, Modal, PageHead } from '../../app/ui'
import { EDITIONS, editionLabel } from './shared'

const MODULE_NAMES: Record<string, string> = {
  PAT: 'Patients', APT: 'Appointments', QUE: 'Queue', OPD: 'OPD', BIL: 'Billing', PHM: 'Pharmacy', LAB: 'Laboratory', IPD: 'In-patients',
  OTM: 'Operation theatre', INS: 'Insurance', CMS: 'Website', RPT: 'Reports', CRM: 'CRM', HRM: 'HR & staff', AIX: 'AI services', WAP: 'WhatsApp',
}

const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA') }

/** License keys for installed (offline) copies. Each key is signed here and works only on the installation it names. */
export default function Licenses() {
  const [rows, setRows] = useState<IssuedLicense[]>([])
  const [keyReady, setKeyReady] = useState(true)
  const [editions, setEditions] = useState<Record<string, string[]>>({})
  const [issuing, setIssuing] = useState<{ base: IssuedLicense | null } | null>(null)
  const [shown, setShown] = useState<IssuedLicense | null>(null)
  const [recovering, setRecovering] = useState(false)
  const load = () => api.platform.licenses().then(r => { setRows(r.licenses); setKeyReady(r.signingKeyReady); setEditions(r.editions) })
  useEffect(() => { load() }, [])
  return (
    <>
      <PageHead title="Licenses" sub="Keys for installed copies (offline app). A key unlocks one installation, for the modules, users and dates it names.">
        <button className="btn secondary" onClick={() => setRecovering(true)} disabled={!keyReady}><ShieldCheck size={16} /> Admin recovery key</button>
        <button className="btn" onClick={() => setIssuing({ base: null })} disabled={!keyReady}><Plus size={16} /> Issue license</button>
      </PageHead>
      {!keyReady && <div className="alert bad" style={{ marginBottom: 16 }}>The signing key is not set up on this server, so keys can't be issued. Place the private key file and set medflow.license.private-key.</div>}
      <DataTable rows={rows} rowKey={r => r.lid} storageKey="platform-licenses" exportName="licenses" onRowClick={setShown}
        columns={[
          { key: 'lid', label: 'License', render: r => <b>{r.lid}</b> },
          { key: 'customer', label: 'Customer' },
          { key: 'edition', label: 'Edition', type: 'enum', value: r => editionLabel(r.edition) },
          { key: 'licenseType', label: 'Type', type: 'enum' },
          { key: 'installationId', label: 'Installation', render: r => <span className="small" style={{ fontFamily: 'monospace' }}>{r.installationId === '*' ? 'Any (trial)' : r.installationId}</span> },
          { key: 'seats', label: 'Users', type: 'number' },
          { key: 'issuedOn', label: 'Issued', type: 'date', render: r => fmtDate(r.issuedOn) },
          { key: 'validUntil', label: 'Valid until', type: 'date', render: r => fmtDate(r.validUntil) },
          { key: 'issuedBy', label: 'Issued by', hidden: true },
          { key: 'note', label: 'Note', hidden: true },
        ]} />
      {recovering && <RecoveryModal onClose={() => setRecovering(false)} />}
      {issuing && <IssueModal editions={editions} base={issuing.base} onClose={() => setIssuing(null)} onIssued={l => { setIssuing(null); setShown(l); load() }} />}
      {shown && <KeyModal license={shown} onClose={() => setShown(null)} onRenew={() => { setIssuing({ base: shown }); setShown(null) }} />}
    </>
  )
}

/** base = license being renewed or changed (pre-fills the form). */
function IssueModal({ editions, base, onClose, onIssued }: { editions: Record<string, string[]>; base: IssuedLicense | null; onClose: () => void; onIssued: (l: IssuedLicense) => void }) {
  const { toast } = useApp()
  const [f, setF] = useState<IssueLicenseInput>({
    customer: base?.customer ?? '', edition: base?.edition ?? 'CLINIC', modules: base ? base.modules.split(',') : editions.CLINIC ?? [],
    seats: base?.seats ?? 5, installationId: base?.installationId === '*' ? '' : base?.installationId ?? '', type: 'SUBSCRIPTION',
    validUntil: plusDays(365), graceDays: base?.graceDays ?? 7, note: '',
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = <K extends keyof IssueLicenseInput>(k: K, v: IssueLicenseInput[K]) => setF(p => ({ ...p, [k]: v }))
  const setEdition = (e: string) => setF(p => ({ ...p, edition: e, modules: editions[e] ?? p.modules }))
  const setType = (t: string) => setF(p => ({ ...p, type: t, validUntil: t === 'TRIAL' ? plusDays(14) : t === 'PERPETUAL' ? plusDays(365 * 30) : plusDays(365) }))
  const toggle = (m: string) => set('modules', (f.modules ?? []).includes(m) ? (f.modules ?? []).filter(x => x !== m) : [...(f.modules ?? []), m])
  const submit = async () => {
    setBusy(true); setErr('')
    try { const l = await api.platform.issueLicense(f); toast('License issued'); onIssued(l) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title="Issue license" onClose={onClose} wide
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !f.customer.trim()} onClick={submit}><KeyRound size={16} /> {busy ? 'Signing…' : 'Issue license key'}</button></>}>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <label className="field">Customer (hospital) name<input value={f.customer} onChange={e => set('customer', e.target.value)} autoFocus /></label>
        <label className="field">Installation ID <span className="small muted">(shown in the customer's app)</span>
          <input value={f.installationId} onChange={e => set('installationId', e.target.value.toUpperCase())} placeholder="K7QM-2XPA-9TRW-4HCN — empty = any (trial ≤ 31 days)" style={{ fontFamily: 'monospace' }} /></label>
        <label className="field">Edition<select value={f.edition} onChange={e => setEdition(e.target.value)}>{EDITIONS.map(e => <option key={e.code} value={e.code}>{e.label}</option>)}</select></label>
        <label className="field">Type<select value={f.type} onChange={e => setType(e.target.value)}>
          <option value="TRIAL">Trial</option><option value="SUBSCRIPTION">Subscription</option><option value="PERPETUAL">Perpetual</option></select></label>
        <label className="field">Users (logins)<input type="number" min={1} value={f.seats} onChange={e => set('seats', Number(e.target.value))} /></label>
        <label className="field">Valid until<input type="date" value={f.validUntil} onChange={e => set('validUntil', e.target.value)} /></label>
        <label className="field">Grace days after expiry<input type="number" min={0} max={60} value={f.graceDays} onChange={e => set('graceDays', Number(e.target.value))} /></label>
        <label className="field">Note (internal)<input value={f.note ?? ''} onChange={e => set('note', e.target.value)} placeholder="e.g. invoice no." /></label>
      </div>
      <div style={{ marginTop: 14 }}>
        <div className="bold" style={{ marginBottom: 8 }}>Modules</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {Object.keys(MODULE_NAMES).map(m => (
            <label key={m} className="row" style={{ gap: 6, padding: '6px 10px', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={(f.modules ?? []).includes(m)} onChange={() => toggle(m)} />{MODULE_NAMES[m]}
            </label>))}
        </div>
      </div>
      {err && <div className="alert bad" style={{ marginTop: 12 }}>{err}</div>}
    </Modal>
  )
}

function KeyModal({ license, onClose, onRenew }: { license: IssuedLicense; onClose: () => void; onRenew: () => void }) {
  const { toast } = useApp()
  const copy = () => navigator.clipboard?.writeText(license.token).then(() => toast('License key copied')).catch(() => {})
  return (
    <Modal title={`License ${license.lid}`} onClose={onClose} wide
      footer={<><button className="btn ghost" onClick={onRenew}>Renew / change</button><button className="btn" onClick={copy}><Copy size={16} /> Copy key</button></>}>
      <div className="stack" style={{ gap: 10 }}>
        <div>{license.customer} · {editionLabel(license.edition)} · {license.seats} users · valid until <b>{fmtDate(license.validUntil)}</b> (+{license.graceDays} days grace)</div>
        <div className="small muted">Installation: <span style={{ fontFamily: 'monospace' }}>{license.installationId === '*' ? 'any (trial key)' : license.installationId}</span> · Modules: {license.modules}</div>
        <textarea readOnly rows={6} value={license.token} style={{ fontFamily: 'monospace', fontSize: 12 }} onFocus={e => e.target.select()} />
        <div className="small muted">Send this key to the customer. They paste it in the app (setup screen, the license popup, or Settings → License). It works offline.</div>
      </div>
    </Modal>
  )
}

/** A hospital's administrator forgot the password: they read the installation ID and request code off their login page. */
function RecoveryModal({ onClose }: { onClose: () => void }) {
  const { toast } = useApp()
  const [inst, setInst] = useState('')
  const [code, setCode] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [key, setKey] = useState<{ key: string; customer: string } | null>(null)
  const make = async () => {
    setBusy(true); setErr('')
    try { setKey(await api.platform.recoveryKey(inst, code, note)) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal title="Administrator recovery key" onClose={onClose}
      footer={key ? <button className="btn" onClick={() => navigator.clipboard?.writeText(key.key).then(() => toast('Recovery key copied'))}><Copy size={16} /> Copy key</button>
        : <button className="btn" disabled={busy || !inst.trim() || !code.trim()} onClick={make}><ShieldCheck size={16} /> {busy ? 'Signing…' : 'Make recovery key'}</button>}>
      {key ? (
        <div className="stack" style={{ gap: 10 }}>
          {key.customer && <div>For <b>{key.customer}</b></div>}
          <textarea readOnly rows={4} value={key.key} style={{ fontFamily: 'monospace', fontSize: 12 }} onFocus={e => e.target.select()} />
          <div className="small muted">Works once, within 24 hours, only on that installation and for that request code. The hospital pastes it on Sign in → Forgot password → recover with a key.</div>
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <div className="small muted">Check who is asking first (call the hospital on a number you already know). Both codes are on their app's "Administrator password recovery" page.</div>
          <label className="field">Installation ID<input value={inst} onChange={e => setInst(e.target.value.toUpperCase())} placeholder="K7QM-2XPA-9TRW-4HCN" style={{ fontFamily: 'monospace' }} autoFocus /></label>
          <label className="field">Request code<input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="R7K2-9QXM" style={{ fontFamily: 'monospace' }} /></label>
          <label className="field">Note (internal)<input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. verified by phone with Dr. Shah" /></label>
          {err && <div className="alert bad">{err}</div>}
        </div>
      )}
    </Modal>
  )
}
