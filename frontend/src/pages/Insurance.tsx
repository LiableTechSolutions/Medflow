import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FileCheck2, Hourglass, IndianRupee, MessageCircleQuestion, Plus, ShieldCheck } from 'lucide-react'
import { Admission, api, Claim, Insurer, Patient, Row } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, Modal, money, PageHead, PatientPicker, Stat, Switch } from '../app/ui'

const FLOW = ['PREAUTH_PENDING', 'PREAUTH_APPROVED', 'SUBMITTED', 'QUERY', 'APPROVED', 'SETTLED']
const LABEL: Record<string, string> = {
  PREAUTH_PENDING: 'Pre-auth pending', PREAUTH_APPROVED: 'Pre-auth approved', SUBMITTED: 'Claim submitted', QUERY: 'Query raised',
  APPROVED: 'Approved', SETTLED: 'Settled', REJECTED: 'Rejected',
}
const TONE: Record<string, string> = { PREAUTH_PENDING: 'warn', PREAUTH_APPROVED: 'info', SUBMITTED: 'primary', QUERY: 'bad', APPROVED: 'ok', SETTLED: 'ok', REJECTED: 'bad' }

function ClaimModal({ onClose, onSaved }: { onClose: () => void; onSaved: (c: Claim[]) => void }) {
  const { toast } = useApp()
  const [p, setP] = useState<Patient | null>(null)
  const [insurers, setInsurers] = useState<Insurer[]>([])
  const [adms, setAdms] = useState<Admission[]>([])
  const [f, setF] = useState({ insurerId: 0, policyNo: '', memberId: '', claimType: 'CASHLESS', admissionId: '', preauthAmount: 0, claimedAmount: 0, notes: '' })
  useEffect(() => { api.insurance.insurers().then(l => { setInsurers(l.filter(x => x.active)); setF(x => ({ ...x, insurerId: l[0]?.id ?? 0 })) }); api.ipd.admissions('ADMITTED').then(setAdms).catch(() => {}) }, [])
  const save = async () => {
    if (!p) return toast('Choose a patient', true)
    try { onSaved(await api.insurance.createClaim({ ...f, patientId: p.id })); toast('Claim created') } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title="New claim / pre-authorisation" wide onClose={onClose} footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Create</button></>}>
      <div className="stack">
        <PatientPicker value={p} onChange={x => { setP(x); const a = adms.find(y => y.patientId === x?.id); if (a) setF(z => ({ ...z, admissionId: String(a.id) })) }} />
        <div className="form-grid">
          <label className="field">Payer<select value={f.insurerId} onChange={e => setF({ ...f, insurerId: Number(e.target.value) })}>{insurers.map(i => <option key={i.id} value={i.id}>{i.name} ({i.kind.toLowerCase()})</option>)}</select></label>
          <label className="field">Claim type<div className="seg">{['CASHLESS', 'REIMBURSEMENT'].map(t => <button key={t} className={f.claimType === t ? 'active' : ''} onClick={() => setF({ ...f, claimType: t })}>{t.toLowerCase()}</button>)}</div></label>
          <label className="field">Policy number<input value={f.policyNo} onChange={e => setF({ ...f, policyNo: e.target.value })} /></label>
          <label className="field">Member / card ID<input value={f.memberId} onChange={e => setF({ ...f, memberId: e.target.value })} /></label>
          <label className="field">Linked admission<select value={f.admissionId} onChange={e => setF({ ...f, admissionId: e.target.value })}><option value="">None (OPD / day-care)</option>{adms.map(a => <option key={a.id} value={a.id}>{a.admNo} · {a.patientName}</option>)}</select></label>
          {f.claimType === 'CASHLESS'
            ? <label className="field">Pre-auth requested (₹)<input type="number" value={f.preauthAmount} onChange={e => setF({ ...f, preauthAmount: Number(e.target.value) })} /></label>
            : <label className="field">Amount claimed (₹)<input type="number" value={f.claimedAmount} onChange={e => setF({ ...f, claimedAmount: Number(e.target.value) })} /></label>}
          <label className="field full">Notes<input value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
        </div>
      </div>
    </Modal>
  )
}

function Claims() {
  const { toast, can } = useApp()
  const [list, setList] = useState<Claim[]>([])
  const [d, setD] = useState<Row | null>(null)
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState<Claim | null>(null)
  const [upd, setUpd] = useState<Record<string, string>>({})
  const load = () => { api.insurance.claims().then(setList); api.insurance.dashboard().then(setD) }
  useEffect(() => { load() }, [])
  const move = async (c: Claim, status?: string) => {
    try {
      const l = await api.insurance.updateClaim(c.id, { status, ...Object.fromEntries(Object.entries(upd).filter(([, v]) => v !== '')) })
      setList(l); setOpen(l.find(x => x.id === c.id) ?? null); setUpd({}); api.insurance.dashboard().then(setD); toast('Claim updated')
    } catch (e) { toast((e as Error).message, true) }
  }
  const edit = can('INS', 'edit')
  return (
    <div className="stack">
      {d && <div className="grid g4">
        <Stat icon={<Hourglass size={20} />} label="Open claims" value={String(d.open)} sub={`${d.preauthPending} pre-auth pending`} tone="#b45309" />
        <Stat icon={<MessageCircleQuestion size={20} />} label="Queries to answer" value={String(d.queries)} tone="#b91c1c" />
        <Stat icon={<IndianRupee size={20} />} label="Receivable" value={money(Number(d.receivable))} sub="submitted / approved" tone="#1d4ed8" />
        <Stat icon={<FileCheck2 size={20} />} label="Settled" value={money(Number(d.settled))} sub={`${money(Number(d.deductions))} deductions`} tone="#15803d" />
      </div>}
      <div className="row" style={{ gap: 6 }}>{FLOW.map((s, i) => <span key={s} className="row small" style={{ gap: 6 }}><span className={'badge ' + TONE[s]}>{(d?.byStatus as Row[] | undefined)?.find(x => x.status === s)?.count as number ?? 0}</span>{LABEL[s]}{i < FLOW.length - 1 && <span className="muted">→</span>}</span>)}</div>
      <DataTable rows={list} rowKey={c => c.id} storageKey="insurance-claims" exportName="claims" onRowClick={c => { setOpen(c); setUpd({}) }}
        actions={edit && <button className="btn sm" onClick={() => setCreating(true)}><Plus size={14} /> New claim</button>} title="Claims"
        columns={[
          { key: 'claimNo', label: 'Claim', render: c => <b className="mono">{c.claimNo}</b> },
          { key: 'patientName', label: 'Patient', render: c => <><b>{c.patientName}</b><div className="small muted">{c.uhid}{c.admNo ? ' · ' + c.admNo : ''}</div></> },
          { key: 'insurerName', label: 'Payer', type: 'enum' },
          { key: 'claimType', label: 'Type', type: 'enum' },
          { key: 'policyNo', label: 'Policy', hidden: true },
          { key: 'preauthAmount', label: 'Pre-auth', type: 'money' },
          { key: 'approvedAmount', label: 'Approved', type: 'money' },
          { key: 'settledAmount', label: 'Settled', type: 'money' },
          { key: 'updatedAt', label: 'Updated', type: 'date' },
          { key: 'status', label: 'Status', type: 'enum', value: c => LABEL[c.status], render: c => <span className={'badge ' + TONE[c.status]}>{LABEL[c.status]}</span> },
        ]} />
      {creating && <ClaimModal onClose={() => setCreating(false)} onSaved={l => { setList(l); setCreating(false); api.insurance.dashboard().then(setD) }} />}
      {open && (
        <Modal title={`${open.claimNo} · ${open.patientName}`} wide onClose={() => setOpen(null)}
          footer={edit && !['SETTLED', 'REJECTED'].includes(open.status) && <>
            <button className="btn secondary" style={{ marginRight: 'auto' }} onClick={() => move(open, 'REJECTED')}>Mark rejected</button>
            {open.status !== 'QUERY' && <button className="btn secondary" onClick={() => move(open, 'QUERY')}>Query raised</button>}
            <button className="btn secondary" onClick={() => move(open)}>Save amounts</button>
            {(() => { const i = FLOW.indexOf(open.status === 'QUERY' ? 'SUBMITTED' : open.status); const next = FLOW[i + 1]; return next ? <button className="btn" onClick={() => move(open, next)}>{LABEL[next]}</button> : null })()}
          </>}>
          <div className="stack">
            <div className="row" style={{ gap: 6 }}>{FLOW.map((s, i) => <span key={s} className={'badge ' + (FLOW.indexOf(open.status) >= i ? 'ok' : '')}>{i + 1}. {LABEL[s]}</span>)}{['QUERY', 'REJECTED'].includes(open.status) && <span className={'badge ' + TONE[open.status]}>{LABEL[open.status]}</span>}</div>
            <div className="grid g2 small">
              <div><span className="muted">Payer:</span> {open.insurerName} ({open.insurerKind.toLowerCase()})</div><div><span className="muted">Type:</span> {open.claimType.toLowerCase()}</div>
              <div><span className="muted">Policy:</span> {open.policyNo || '—'}</div><div><span className="muted">Member ID:</span> {open.memberId || '—'}</div>
              <div><span className="muted">Admission:</span> {open.admNo || '—'}</div><div><span className="muted">Opened:</span> {fmtDate(open.createdAt)}</div>
            </div>
            <div className="form-grid">
              {[['approvedAmount', 'Approved amount', open.approvedAmount], ['claimedAmount', 'Final claim amount', open.claimedAmount], ['settledAmount', 'Settled amount', open.settledAmount]].map(([k, l, v]) => (
                <label key={k as string} className="field">{l as string}<input type="number" disabled={!edit} placeholder={String(v)} value={upd[k as string] ?? ''} onChange={e => setUpd({ ...upd, [k as string]: e.target.value })} /></label>))}
              <div className="field"><span>Pre-auth requested</span><b style={{ fontSize: 16 }}>{money(open.preauthAmount)}</b></div>
              <label className="field full">Notes / query details<textarea rows={3} disabled={!edit} placeholder={open.notes} value={upd.notes ?? ''} onChange={e => setUpd({ ...upd, notes: e.target.value })} /></label>
            </div>
            {open.notes && <div className="alert info small">{open.notes}</div>}
          </div>
        </Modal>
      )}
    </div>
  )
}

function Payers() {
  const { toast, can } = useApp()
  const [list, setList] = useState<Insurer[]>([])
  const [edit, setEdit] = useState<Insurer | null>(null)
  useEffect(() => { api.insurance.insurers().then(setList) }, [])
  return (
    <>
      <DataTable rows={list} rowKey={i => i.id!} storageKey="insurance-payers" title="Insurers, TPAs & corporates" onRowClick={i => can('INS', 'edit') && setEdit(i)}
        actions={can('INS', 'edit') && <button className="btn sm" onClick={() => setEdit({ name: '', kind: 'INSURER', active: true })}><Plus size={14} /> Add payer</button>}
        columns={[{ key: 'name', label: 'Payer', render: i => <b>{i.name}</b> }, { key: 'kind', label: 'Type', type: 'enum' }, { key: 'contact', label: 'Contact' },
          { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
          { key: 'active', label: 'Status', type: 'enum', value: i => i.active ? 'Active' : 'Inactive', render: i => <span className={'badge ' + (i.active ? 'ok' : '')}>{i.active ? 'Active' : 'Inactive'}</span> }]} />
      {edit && (
        <Modal title={edit.id ? 'Edit payer' : 'Add payer'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button>
          <button className="btn" onClick={async () => { try { setList(await api.insurance.saveInsurer(edit)); setEdit(null); toast('Saved') } catch (e) { toast((e as Error).message, true) } }}>Save</button></>}>
          <div className="form-grid">
            <label className="field full">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Type<select value={edit.kind} onChange={e => setEdit({ ...edit, kind: e.target.value })}>{['INSURER', 'TPA', 'GOVT', 'CORPORATE'].map(k => <option key={k}>{k}</option>)}</select></label>
            <label className="field">Contact<input value={edit.contact ?? ''} onChange={e => setEdit({ ...edit, contact: e.target.value })} /></label>
            <label className="field">Phone<input value={edit.phone ?? ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} /></label>
            <label className="field">Email<input value={edit.email ?? ''} onChange={e => setEdit({ ...edit, email: e.target.value })} /></label>
            {edit.id && <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active</div>}
          </div>
        </Modal>
      )}
    </>
  )
}

export default function Insurance() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'claims'
  return (
    <>
      <PageHead title="Insurance & TPA" sub="Cashless pre-authorisation, claim submission, queries and settlements" />
      <div className="tabs">{[['claims', 'Claims'], ['payers', 'Payers']].map(([k, l]) => <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{k === 'claims' && <ShieldCheck size={14} />} {l}</button>)}</div>
      {tab === 'claims' ? <Claims /> : <Payers />}
    </>
  )
}
