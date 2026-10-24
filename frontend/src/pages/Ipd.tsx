import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRightLeft, BedDouble, ClipboardPlus, FileText, HeartPulse, LogOut, Pill, Plus, Printer, Receipt, Scissors, Sparkles, Stethoscope, Trash2 } from 'lucide-react'
import { AdmissionDetail, Admission, api, Bed, Doctor, Patient, Row, Service, Ward } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, fmtTime, Modal, money, PageHead, PatientPicker, Stat } from '../app/ui'
import { print } from '../app/printDocs'

const BED_TONE: Record<string, string> = { AVAILABLE: '#15803d', OCCUPIED: '#b91c1c', CLEANING: '#b45309', MAINTENANCE: '#64748b' }

export function AdmitModal({ bed, onClose, onDone }: { bed?: Bed | null; onClose: () => void; onDone: (id: number) => void }) {
  const { toast } = useApp()
  const [p, setP] = useState<Patient | null>(null)
  const [beds, setBeds] = useState<Bed[]>([])
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [f, setF] = useState({ bedId: bed?.id ?? 0, doctorId: 0, reason: '', diagnosis: '', deposit: 0 })
  useEffect(() => {
    api.ipd.beds().then(b => { setBeds(b.filter(x => x.status === 'AVAILABLE')); if (!bed) setF(x => ({ ...x, bedId: b.find(y => y.status === 'AVAILABLE')?.id ?? 0 })) })
    api.doctors().then(d => { setDoctors(d.filter(x => x.active)); setF(x => ({ ...x, doctorId: d[0]?.id ?? 0 })) })
  }, [])
  const save = async () => {
    if (!p || !f.bedId) return toast('Choose a patient and a bed', true)
    try { const r = await api.ipd.admit({ patientId: p.id, ...f }); toast(`Admitted · ${r.admission.admNo}`); onDone(r.admission.id) } catch (e) { toast((e as Error).message, true) }
  }
  const sel = beds.find(b => b.id === f.bedId)
  return (
    <Modal title="Admit patient" wide onClose={onClose} footer={<><span className="muted" style={{ marginRight: 'auto' }}>{sel ? `${sel.wardName} · ${money(sel.dailyRate)}/day` : ''}</span><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Admit</button></>}>
      <div className="stack">
        <PatientPicker value={p} onChange={setP} />
        <div className="form-grid">
          <label className="field">Bed<select value={f.bedId} onChange={e => setF({ ...f, bedId: Number(e.target.value) })}>
            {beds.map(b => <option key={b.id} value={b.id}>{b.wardName} — {b.bedNo} ({money(b.dailyRate)}/day)</option>)}</select></label>
          <label className="field">Admitting doctor<select value={f.doctorId} onChange={e => setF({ ...f, doctorId: Number(e.target.value) })}>{doctors.map(d => <option key={d.id} value={d.id}>{d.fullName} — {d.specialty}</option>)}</select></label>
          <label className="field full">Reason for admission<input value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="Presenting complaints" /></label>
          <label className="field">Provisional diagnosis<input value={f.diagnosis} onChange={e => setF({ ...f, diagnosis: e.target.value })} /></label>
          <label className="field">Advance deposit (₹)<input type="number" value={f.deposit} onChange={e => setF({ ...f, deposit: Number(e.target.value) })} /></label>
        </div>
      </div>
    </Modal>
  )
}

function BedBoard() {
  const { toast, can } = useApp()
  const nav = useNavigate()
  const [beds, setBeds] = useState<Bed[]>([])
  const [d, setD] = useState<Row | null>(null)
  const [admit, setAdmit] = useState<Bed | null | undefined>(undefined)
  const load = () => { api.ipd.beds().then(setBeds); api.ipd.dashboard().then(setD) }
  useEffect(() => { load() }, [])
  const wards = [...new Set(beds.map(b => b.wardName))]
  const setStatus = async (b: Bed, s: string) => { try { setBeds(await api.ipd.bedStatus(b.id, s)); api.ipd.dashboard().then(setD) } catch (e) { toast((e as Error).message, true) } }
  const edit = can('IPD', 'edit')
  return (
    <div className="stack">
      {d && <div className="grid g4">
        <Stat icon={<BedDouble size={20} />} label="Occupancy" value={`${d.occupancyPct}%`} sub={`${d.occupied} of ${d.beds} beds`} tone="#b91c1c" />
        <Stat icon={<BedDouble size={20} />} label="Available now" value={String(d.available)} sub={`${d.cleaning} being cleaned`} tone="#15803d" />
        <Stat icon={<ClipboardPlus size={20} />} label="Admitted today" value={String(d.admittedToday)} sub={`${d.dischargedToday} discharged today`} />
        <Stat icon={<HeartPulse size={20} />} label="Average length of stay" value={d.alos === null ? '—' : `${d.alos} d`} sub="discharged patients" tone="#1d4ed8" />
      </div>}
      <div className="row small">{Object.entries(BED_TONE).map(([k, c]) => <span key={k} className="row" style={{ gap: 6 }}><span className="dot" style={{ background: c }} />{k.toLowerCase()}</span>)}
        <span className="spacer" />{edit && <button className="btn" onClick={() => setAdmit(null)}><Plus size={16} /> Admit patient</button>}</div>
      {wards.map(w => (
        <div className="card" key={w}>
          <div className="card-head"><h3>{w}</h3><span className="small muted">{beds.filter(b => b.wardName === w && b.admissionId).length}/{beds.filter(b => b.wardName === w).length} occupied · {money(beds.find(b => b.wardName === w)?.dailyRate)}/day</span></div>
          <div className="card-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(170px, 100%), 1fr))', gap: 10 }}>
            {beds.filter(b => b.wardName === w).map(b => (
              <div key={b.id} className="card" style={{ padding: 12, borderTop: `4px solid ${BED_TONE[b.status]}`, cursor: b.admissionId || (edit && b.status === 'AVAILABLE') ? 'pointer' : 'default' }}
                onClick={() => b.admissionId ? nav('/app/ipd/' + b.admissionId) : edit && b.status === 'AVAILABLE' ? setAdmit(b) : undefined}>
                <div className="row"><b>{b.bedNo}</b><span className="spacer" /><span className="small" style={{ color: BED_TONE[b.status], fontWeight: 600 }}>{b.status.toLowerCase()}</span></div>
                {b.admissionId ? <><div className="bold small" style={{ marginTop: 6 }}>{b.patientName}</div><div className="small muted">{b.admNo} · since {fmtDate(b.admittedAt)}</div></>
                  : b.status === 'AVAILABLE' ? <div className="small muted" style={{ marginTop: 6 }}>{edit ? 'Click to admit' : 'Free'}</div>
                  : edit && <button className="btn secondary sm" style={{ marginTop: 8 }} onClick={e => { e.stopPropagation(); setStatus(b, 'AVAILABLE') }}>Mark ready</button>}
                {edit && b.status === 'AVAILABLE' && <button className="btn ghost sm" style={{ marginTop: 4, padding: '2px 0' }} onClick={e => { e.stopPropagation(); setStatus(b, 'MAINTENANCE') }}>Block bed</button>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {admit !== undefined && <AdmitModal bed={admit} onClose={() => setAdmit(undefined)} onDone={id => nav('/app/ipd/' + id)} />}
    </div>
  )
}

function Admissions() {
  const nav = useNavigate()
  const [list, setList] = useState<Admission[]>([])
  useEffect(() => { api.ipd.admissions().then(setList) }, [])
  return (
    <DataTable rows={list} rowKey={a => a.id} storageKey="ipd-admissions" exportName="admissions" onRowClick={a => nav('/app/ipd/' + a.id)}
      columns={[
        { key: 'admNo', label: 'Admission', render: a => <b className="mono">{a.admNo}</b> },
        { key: 'patientName', label: 'Patient', render: a => <><b>{a.patientName}</b><div className="small muted">{a.uhid}</div></> },
        { key: 'wardName', label: 'Ward', type: 'enum' },
        { key: 'bedNo', label: 'Bed' },
        { key: 'doctorName', label: 'Doctor', type: 'enum' },
        { key: 'diagnosis', label: 'Diagnosis' },
        { key: 'admittedAt', label: 'Admitted', type: 'date' },
        { key: 'dischargedAt', label: 'Discharged', type: 'date', hidden: true },
        { key: 'days', label: 'Days', type: 'number' },
        { key: 'running', label: 'Running bill', type: 'money', value: a => Number(a.bedCharges) + Number(a.otherCharges) },
        { key: 'deposit', label: 'Deposit', type: 'money', hidden: true },
        { key: 'status', label: 'Status', type: 'enum', render: a => <span className={'badge ' + (a.status === 'ADMITTED' ? 'warn' : 'ok')}>{a.status.toLowerCase()}</span> },
      ]} />
  )
}

function Wards() {
  const { toast, can } = useApp()
  const [list, setList] = useState<Ward[]>([])
  const [beds, setBeds] = useState<Bed[]>([])
  const [edit, setEdit] = useState<Record<string, unknown> | null>(null)
  const load = () => { api.ipd.wards().then(setList); api.ipd.beds().then(setBeds) }
  useEffect(() => { load() }, [])
  const save = async () => { try { await api.ipd.saveWard(edit!); setEdit(null); load(); toast('Ward saved') } catch (e) { toast((e as Error).message, true) } }
  return (
    <>
      <DataTable rows={list} rowKey={w => w.id} storageKey="ipd-wards" title="Wards & room tariffs" onRowClick={w => can('IPD', 'edit') && setEdit({ ...w })}
        actions={can('IPD', 'edit') && <button className="btn sm" onClick={() => setEdit({ name: '', wardType: 'GENERAL', floor: '', dailyRate: 1000, beds: 6, bedPrefix: '' })}><Plus size={14} /> Add ward</button>}
        columns={[
          { key: 'name', label: 'Ward', render: w => <b>{w.name}</b> }, { key: 'wardType', label: 'Type', type: 'enum' }, { key: 'floor', label: 'Floor' },
          { key: 'beds', label: 'Beds', type: 'number', value: w => beds.filter(b => b.wardId === w.id).length },
          { key: 'occupied', label: 'Occupied', type: 'number', value: w => beds.filter(b => b.wardId === w.id && b.admissionId).length },
          { key: 'dailyRate', label: 'Rate / day', type: 'money' },
        ]} />
      {edit && (
        <Modal title={edit.id ? 'Edit ward' : 'Add ward'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field">Name<input value={String(edit.name ?? '')} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Type<select value={String(edit.wardType)} onChange={e => setEdit({ ...edit, wardType: e.target.value })}>{['GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'DELUXE', 'ICU', 'NICU', 'HDU', 'DAYCARE'].map(x => <option key={x}>{x}</option>)}</select></label>
            <label className="field">Floor<input value={String(edit.floor ?? '')} onChange={e => setEdit({ ...edit, floor: e.target.value })} /></label>
            <label className="field">Room rent / day (₹)<input type="number" value={Number(edit.dailyRate)} onChange={e => setEdit({ ...edit, dailyRate: Number(e.target.value) })} /></label>
            {!edit.id && <><label className="field">Number of beds<input type="number" min={0} value={Number(edit.beds)} onChange={e => setEdit({ ...edit, beds: Number(e.target.value) })} /></label>
              <label className="field">Bed prefix<input value={String(edit.bedPrefix ?? '')} placeholder="e.g. W3" onChange={e => setEdit({ ...edit, bedPrefix: e.target.value })} /></label></>}
          </div>
        </Modal>
      )}
    </>
  )
}

export default function Ipd() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'board'
  return (
    <>
      <PageHead title="In-patients (IPD)" sub="Bed management, admissions, nursing notes, charges and discharge" />
      <div className="tabs">{[['board', 'Bed board'], ['admissions', 'Admissions'], ['wards', 'Wards & tariffs']].map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{l}</button>)}</div>
      {tab === 'board' && <BedBoard />}
      {tab === 'admissions' && <Admissions />}
      {tab === 'wards' && <Wards />}
    </>
  )
}

// ------------------------------------------------------------------ admission record

const VITAL_KEYS: [string, string][] = [['bp', 'BP'], ['pulse', 'Pulse'], ['temp', 'Temp °F'], ['spo2', 'SpO₂ %'], ['rr', 'Resp. rate'], ['sugar', 'Sugar']]

export function AdmissionPage() {
  const id = Number(useParams().id)
  const { toast, can, cfg, enabled } = useApp()
  const [d, setD] = useState<AdmissionDetail | null>(null)
  const [services, setServices] = useState<Service[]>([])
  const [note, setNote] = useState({ noteType: 'NURSING', body: '' })
  const [vitals, setVitals] = useState<Record<string, string>>({})
  const [charge, setCharge] = useState({ description: '', qty: 1, rate: 0, category: 'SERVICE' })
  const [transfer, setTransfer] = useState<Bed[] | null>(null)
  const [discharge, setDischarge] = useState<{ type: string; summary: string; engine?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.ipd.admission(id).then(setD); api.services().then(setServices) }, [id])
  if (!d) return null
  const a = d.admission
  const open = a.status === 'ADMITTED'
  const edit = can('IPD', 'edit') && open
  const total = Number(a.bedCharges) + Number(a.otherCharges)

  const addNote = async () => {
    const v = Object.fromEntries(Object.entries(vitals).filter(([, x]) => x))
    if (!note.body.trim() && !Object.keys(v).length) return
    setD(await api.ipd.note(id, { noteType: Object.keys(v).length && !note.body.trim() ? 'VITALS' : note.noteType, body: note.body || undefined, vitals: Object.keys(v).length ? JSON.stringify(v) : undefined }))
    setNote({ ...note, body: '' }); setVitals({}); toast('Saved to the chart')
  }
  const addCharge = async () => {
    if (!charge.description.trim() || charge.rate <= 0) return toast('Enter a description and rate', true)
    setD(await api.ipd.charge(id, charge)); setCharge({ description: '', qty: 1, rate: 0, category: 'SERVICE' }); toast('Charge added')
  }
  const startDischarge = async () => {
    setDischarge({ type: 'NORMAL', summary: a.dischargeSummary ?? '' })
    if (!a.dischargeSummary && enabled('AIX') && can('AIX')) {
      setBusy(true)
      try { const r = await api.ai.dischargeSummary(id); setDischarge({ type: 'NORMAL', summary: r.text, engine: r.engine }) } catch { /* no AI access */ } finally { setBusy(false) }
    }
  }
  const finish = async () => {
    if (!discharge) return
    try { const r = await api.ipd.discharge(id, discharge.type, discharge.summary); setD(r); setDischarge(null); toast('Discharged — final bill created in Billing') }
    catch (e) { toast((e as Error).message, true) }
  }

  return (
    <>
      <PageHead title={`${a.patientName} · ${a.admNo}`} sub={<><Link to="/app/ipd">← Bed board</Link> · {a.wardName} {a.bedNo} · admitted {fmtDate(a.admittedAt)} {fmtTime(a.admittedAt)} · day {a.days}</>}>
        <span className={'badge ' + (open ? 'warn' : 'ok')}>{a.status.toLowerCase()}</span>
        {a.dischargeSummary && <button className="btn secondary" onClick={() => print.discharge(cfg, d, a.dischargeSummary ?? '')}><Printer size={16} /> Discharge summary</button>}
        {a.invoiceId && <Link className="btn secondary" to={`/app/billing?invoice=${a.invoiceId}`}><Receipt size={16} /> Final bill</Link>}
        {open && enabled('OTM') && can('OTM', 'edit') && <Link className="btn secondary" to={`/app/ot?new=1&patient=${a.patientId}&admission=${a.id}`}><Scissors size={16} /> Schedule surgery</Link>}
        {edit && <button className="btn secondary" onClick={async () => setTransfer((await api.ipd.beds()).filter(b => b.status === 'AVAILABLE'))}><ArrowRightLeft size={16} /> Transfer</button>}
        {edit && <button className="btn" onClick={startDischarge}><LogOut size={16} /> Discharge</button>}
      </PageHead>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat icon={<Stethoscope size={20} />} label="Treating doctor" value={<span style={{ fontSize: 17 }}>{a.doctorName}</span>} sub={a.diagnosis} />
        <Stat icon={<BedDouble size={20} />} label="Room rent" value={money(a.bedCharges)} sub={`${a.days} day(s) · ${money(a.dailyRate)}/day`} />
        <Stat icon={<Receipt size={20} />} label="Running bill" value={money(total)} sub={`${money(a.otherCharges)} services`} tone="#b45309" />
        <Stat icon={<Receipt size={20} />} label={total > a.deposit ? 'Balance due' : 'Refund due'} value={money(Math.abs(total - Number(a.deposit)))} sub={`Deposit ${money(a.deposit)}`} tone={total > a.deposit ? '#b91c1c' : '#15803d'} />
      </div>
      <div className="split">
        <div className="stack">
          {edit && (
            <div className="card">
              <div className="card-head"><h3><HeartPulse size={16} style={{ verticalAlign: -3 }} /> Chart entry</h3>
                <div className="seg">{[['NURSING', 'Nursing'], ['DOCTOR', 'Doctor round'], ['MEDICATION', 'Medication']].map(([k, l]) => <button key={k} className={note.noteType === k ? 'active' : ''} onClick={() => setNote({ ...note, noteType: k })}>{l}</button>)}</div></div>
              <div className="card-pad stack" style={{ gap: 10 }}>
                <div className="vitals">{VITAL_KEYS.map(([k, l]) => <div className="vital" key={k}><span>{l}</span><input value={vitals[k] ?? ''} onChange={e => setVitals({ ...vitals, [k]: e.target.value })} /></div>)}</div>
                <textarea rows={2} placeholder={note.noteType === 'MEDICATION' ? 'e.g. Inj. Ceftriaxone 1 g IV given at 10:00' : 'Observation / plan'} value={note.body} onChange={e => setNote({ ...note, body: e.target.value })} />
                <button className="btn" style={{ alignSelf: 'flex-end' }} onClick={addNote}><ClipboardPlus size={15} /> Save to chart</button>
              </div>
            </div>
          )}
          <div className="card">
            <div className="card-head"><h3>Clinical timeline</h3><span className="small muted">{d.notes.length} entries</span></div>
            <div className="card-pad">
              <div className="timeline">{d.notes.map(n => {
                const v = n.vitals ? JSON.parse(n.vitals) as Record<string, string> : null
                return (
                  <div className="tl-item" key={n.id}>
                    <div className="row"><span className={'badge ' + (n.noteType === 'DOCTOR' ? 'primary' : n.noteType === 'MEDICATION' ? 'info' : n.noteType === 'VITALS' ? 'warn' : '')}>
                      {n.noteType === 'MEDICATION' ? <Pill size={11} /> : n.noteType === 'DOCTOR' ? <Stethoscope size={11} /> : <HeartPulse size={11} />} {n.noteType.toLowerCase()}</span>
                      <span className="small muted">{fmtDate(n.at)} {fmtTime(n.at)} · {n.author}</span></div>
                    {n.body && <div style={{ marginTop: 4 }}>{n.body}</div>}
                    {v && <div className="row small" style={{ marginTop: 4, gap: 12 }}>{Object.entries(v).map(([k, x]) => <span key={k}><span className="muted">{k.toUpperCase()}</span> <b>{x}</b></span>)}</div>}
                  </div>
                )
              })}</div>
              {d.notes.length === 0 && <span className="muted">No entries yet.</span>}
            </div>
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>Charges</h3><span className="bold">{money(total)}</span></div>
            <table className="tbl"><tbody>
              <tr><td>Room rent ({a.days} d)</td><td className="right mono">{money(a.bedCharges)}</td><td /></tr>
              {d.charges.map(c => <tr key={c.id}><td>{c.description}{c.qty > 1 && <span className="muted"> ×{c.qty}</span>}<div className="small muted">{c.category.toLowerCase()} · {fmtDate(c.at)}</div></td>
                <td className="right mono">{money(c.amount)}</td>
                <td>{edit && <button className="icon-btn" onClick={async () => setD(await api.ipd.removeCharge(id, c.id))}><Trash2 size={14} /></button>}</td></tr>)}
            </tbody></table>
            {edit && <div className="card-pad stack" style={{ gap: 8, borderTop: '1px solid var(--border)' }}>
              <select value="" onChange={e => { const s = services.find(x => String(x.id) === e.target.value); if (s) setCharge({ description: s.name, qty: 1, rate: Number(s.price), category: s.category.toUpperCase() }) }}>
                <option value="">Pick from price list…</option>{services.map(s => <option key={s.id} value={s.id}>{s.name} · {money(s.price)}</option>)}</select>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input style={{ flex: 1 }} placeholder="Description" value={charge.description} onChange={e => setCharge({ ...charge, description: e.target.value })} />
                <input type="number" style={{ width: 60 }} value={charge.qty} onChange={e => setCharge({ ...charge, qty: Math.max(1, Number(e.target.value)) })} />
                <input type="number" style={{ width: 90 }} placeholder="Rate" value={charge.rate || ''} onChange={e => setCharge({ ...charge, rate: Number(e.target.value) })} />
              </div>
              <button className="btn secondary sm" onClick={addCharge}><Plus size={14} /> Add charge</button>
            </div>}
          </div>
          <div className="card card-pad small stack" style={{ gap: 6 }}>
            <b>Stay</b>
            <div><span className="muted">Reason:</span> {a.reason}</div>
            {d.beds.map((b, i) => <div key={i}><span className="muted">{String(b.ward)} {String(b.bed_no)}:</span> {fmtDate(String(b.from_at))} → {b.to_at ? fmtDate(String(b.to_at)) : 'now'}</div>)}
            {a.dischargedAt && <div><span className="muted">Discharged:</span> {fmtDate(a.dischargedAt)} ({a.dischargeType?.toLowerCase()})</div>}
          </div>
        </div>
      </div>

      {transfer && (
        <Modal title="Transfer to another bed" onClose={() => setTransfer(null)}>
          <div className="grid g2">{transfer.map(b => (
            <button key={b.id} className="card card-pad" style={{ cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left' }}
              onClick={async () => { try { setD(await api.ipd.transfer(id, b.id)); setTransfer(null); toast(`Moved to ${b.bedNo}`) } catch (e) { toast((e as Error).message, true) } }}>
              <b>{b.bedNo}</b><div className="small muted">{b.wardName} · {money(b.dailyRate)}/day</div></button>))}</div>
        </Modal>
      )}
      {discharge && (
        <Modal title="Discharge patient" wide onClose={() => setDischarge(null)}
          footer={<><button className="btn secondary" style={{ marginRight: 'auto' }} onClick={async () => { setD(await api.ipd.summary(id, discharge.summary)); toast('Summary saved as draft') }}>Save draft</button>
            <button className="btn secondary" onClick={() => print.discharge(cfg, d, discharge.summary)}><Printer size={16} /> Preview print</button>
            <button className="btn" onClick={finish}><LogOut size={16} /> Discharge &amp; create final bill</button></>}>
          <div className="stack">
            <div className="row">
              <label className="field">Discharge type<select value={discharge.type} onChange={e => setDischarge({ ...discharge, type: e.target.value })}>
                {[['NORMAL', 'Normal / recovered'], ['LAMA', 'Left against medical advice'], ['REFERRED', 'Referred / transferred out'], ['DEATH', 'Death']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <span className="spacer" />
              {enabled('AIX') && can('AIX') && <button className="btn secondary sm" disabled={busy} onClick={async () => { setBusy(true); try { const r = await api.ai.dischargeSummary(id); setDischarge({ ...discharge, summary: r.text, engine: r.engine }) } finally { setBusy(false) } }}>
                <Sparkles size={14} /> {busy ? 'Drafting…' : 'Draft with AI'}</button>}
            </div>
            {discharge.engine && <div className="alert info small"><Sparkles size={14} /> {discharge.engine === 'claude' ? 'Drafted by Claude' : 'Drafted from the chart (template)'} — review and edit before discharge.</div>}
            <label className="field">Discharge summary<textarea rows={16} value={discharge.summary} onChange={e => setDischarge({ ...discharge, summary: e.target.value })} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }} /></label>
            <div className="small muted"><FileText size={13} /> Final bill: room rent {money(a.bedCharges)} + services {money(a.otherCharges)} = <b>{money(total)}</b>; deposit {money(a.deposit)} is recorded as payment.</div>
          </div>
        </Modal>
      )}
    </>
  )
}
