import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, CalendarPlus, FlaskConical, Pencil, Receipt, Scissors, Sparkles } from 'lucide-react'
import { useApp } from '../app/context'
import { api, Encounter, Invoice, LabOrder, Patient, TimelineEvent } from '../api'
import { age, Empty, fmtDate, initials, money, PageHead, Status } from '../app/ui'
import { PatientForm } from './Patients'
import { BookModal } from './Appointments'
import { FamilyCard } from './FamilyCard'
import { RELATIONS } from '../app/patientForms'
import { WhatsAppButton } from '../app/whatsapp'
import { Attachments } from '../app/extras'

export default function PatientDetail() {
  const id = Number(useParams().id)
  const nav = useNavigate()
  const { enabled, can } = useApp()
  const [data, setData] = useState<{ patient: Patient; events: TimelineEvent[]; outstanding: number; visits: number } | null>(null)
  const [tab, setTab] = useState('timeline')
  const [encounters, setEncounters] = useState<Encounter[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [labs, setLabs] = useState<LabOrder[]>([])
  const [ai, setAi] = useState<string[] | null>(null)
  const [edit, setEdit] = useState(false)
  const [book, setBook] = useState(false)

  const load = () => {
    api.timeline(id).then(setData)
    api.encounters(id).then(setEncounters)
    api.invoices().then(l => setInvoices(l.filter(i => i.patientId === id)))
    api.labOrders(id).then(setLabs)
  }
  useEffect(() => { load(); setAi(null) }, [id])
  if (!data) return null
  const p = data.patient

  return (
    <>
      <PageHead title="Patient record" sub={<Link to="/app/patients">← All patients</Link>}>
        <WhatsAppButton phone={p.phone} patientId={p.id} vars={{ name: p.fullName, uhid: p.uhid }} />
        <button className="btn secondary" onClick={() => setEdit(true)}><Pencil size={16} /> Edit</button>
        <button className="btn secondary" onClick={() => nav('/app/billing?patient=' + p.id)}><Receipt size={16} /> New bill</button>
        <button className="btn secondary" onClick={() => nav('/app/lab?patient=' + p.id)}><FlaskConical size={16} /> Order test</button>
        {enabled('OTM') && can('OTM', 'edit') && <button className="btn secondary" onClick={() => nav('/app/ot?new=1&patient=' + p.id)}><Scissors size={16} /> Schedule surgery</button>}
        <button className="btn" onClick={() => setBook(true)}><CalendarPlus size={16} /> Book visit</button>
      </PageHead>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 18, alignItems: 'flex-start' }}>
          <div className="avatar" style={{ width: 64, height: 64, fontSize: 22 }}>{initials(p.fullName)}</div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <h2 style={{ fontSize: 22 }}>{p.fullName}</h2>
            <div className="row muted" style={{ marginTop: 6, gap: 14 }}>
              <span className="mono">{p.uhid}</span><span>{p.dobApprox ? '~' : ''}{age(p.dob)} · {p.gender}</span><span>{p.phone ?? 'No mobile'}</span>{p.email && <span>{p.email}</span>}{p.familyName && <span>{p.familyName}{p.relation ? ' · ' + RELATIONS[p.relation] : ''}</span>}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              {p.bloodGroup && <span className="badge">Blood {p.bloodGroup}</span>}
              {p.allergies ? <span className="badge bad"><AlertTriangle size={12} /> Allergy: {p.allergies}</span> : <span className="badge ok">No known allergies</span>}
              {p.address && <span className="badge">{p.address}{p.city ? ', ' + p.city : ''}</span>}
              {p.abhaNo && <span className="badge">ABHA {p.abhaNo}</span>}
              {p.emergencyPhone && <span className="badge">Emergency: {p.emergencyName ?? ''} {p.emergencyPhone}</span>}
            </div>
          </div>
          <div className="grid g2" style={{ minWidth: 260 }}>
            <div className="card card-pad"><div className="stat-label">Visits</div><div className="stat-value">{data.visits}</div></div>
            <div className="card card-pad"><div className="stat-label">Outstanding</div><div className="stat-value" style={{ color: data.outstanding > 0 ? 'var(--bad)' : undefined }}>{money(data.outstanding)}</div></div>
          </div>
        </div>
      </div>

      <div className="split">
        <div className="card">
          <div className="tabs" style={{ padding: '0 12px', marginBottom: 0 }}>
            {[['timeline', 'Timeline'], ['visits', `Consultations (${encounters.length})`], ['labs', `Lab (${labs.length})`], ['bills', `Bills (${invoices.length})`], ['files', 'Files']].map(([k, l]) =>
              <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          <div className="card-pad">
            {tab === 'timeline' && (data.events.length ? (
              <div className="timeline">
                {data.events.map((e, i) => (
                  <div className="tl-item" key={i}>
                    <div className="row"><b>{e.title}</b><Status s={e.status} /><span className="spacer" /><span className="small muted">{fmtDate(e.at)}</span></div>
                    {e.detail && <div className="muted small" style={{ marginTop: 3 }}>{e.detail}</div>}
                  </div>
                ))}
              </div>
            ) : <Empty text="No activity yet." />)}
            {tab === 'visits' && (encounters.length ? encounters.map(e => (
              <div key={e.id} className="card card-pad" style={{ marginBottom: 10 }}>
                <div className="row"><b>{e.diagnosis || 'Consultation'}</b><Status s={e.status} /><span className="spacer" /><span className="small muted">{fmtDate(e.visitAt)} · {e.doctorName}</span></div>
                {e.complaints && <div className="small" style={{ marginTop: 6 }}><span className="muted">Complaints:</span> {e.complaints}</div>}
                {e.prescription.length > 0 && <div className="small" style={{ marginTop: 4 }}><span className="muted">Rx:</span> {e.prescription.map(r => `${r.drug} ${r.frequency ?? ''}`).join(' · ')}</div>}
                <div style={{ marginTop: 8 }}><Link className="small bold" to={'/app/opd/' + e.id}>Open note →</Link></div>
              </div>
            )) : <Empty text="No consultations yet." />)}
            {tab === 'labs' && (labs.length ? labs.map(o => (
              <div key={o.id} className="card card-pad" style={{ marginBottom: 10 }}>
                <div className="row"><b className="mono">{o.orderNo}</b><Status s={o.status} /><span className="spacer" /><span className="small muted">{fmtDate(o.orderedAt)}</span></div>
                <table className="tbl" style={{ marginTop: 8 }}><tbody>{o.items.map(i => (
                  <tr key={i.id}><td>{i.name}</td><td className="mono">{i.result ?? '—'} {i.result && i.unit}</td><td className="small muted">{i.refLow}–{i.refHigh}</td><td><Status s={i.flag} /></td></tr>
                ))}</tbody></table>
              </div>
            )) : <Empty text="No lab orders." />)}
            {tab === 'bills' && (invoices.length ? (
              <table className="tbl"><thead><tr><th>Invoice</th><th>Date</th><th className="right">Total</th><th className="right">Paid</th><th>Status</th></tr></thead>
                <tbody>{invoices.map(i => <tr key={i.id} className="click" onClick={() => nav('/app/billing?invoice=' + i.id)}><td className="mono bold">{i.invoiceNo}</td><td>{fmtDate(i.invoiceDate)}</td><td className="right mono">{money(i.total)}</td><td className="right mono">{money(i.paid)}</td><td><Status s={i.status} /></td></tr>)}</tbody></table>
            ) : <Empty text="No bills." />)}
            {tab === 'files' && <Attachments entity="patient" entityId={id} title="Reports, scans & documents" />}
          </div>
        </div>
        <div className="stack">
          <FamilyCard patientId={id} onChanged={load} />
          <div className="ai-box">
            <div className="row"><Sparkles size={18} color="var(--primary)" /><b>AI patient summary</b><span className="spacer" />
              <button className="btn sm" onClick={() => api.aiSummary(id).then(r => setAi(r.points))}>{ai ? 'Refresh' : 'Generate'}</button></div>
            {ai ? <ul>{ai.map((x, i) => <li key={i}>{x}</li>)}</ul> : <div className="small muted" style={{ marginTop: 6 }}>One-click summary of history, medication, allergies and abnormal labs.</div>}
          </div>
          <div className="card">
            <div className="card-head"><h3>Latest vitals</h3></div>
            <div className="card-pad">
              {encounters[0] && Object.keys(encounters[0].vitals).length ? (
                <div className="grid g2">{Object.entries(encounters[0].vitals).map(([k, v]) => <div key={k}><div className="small muted">{k.toUpperCase()}</div><div className="bold">{v}</div></div>)}</div>
              ) : <span className="muted">Not recorded</span>}
            </div>
          </div>
        </div>
      </div>
      {edit && <PatientForm initial={p} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load() }} />}
      {book && <BookModal patient={p} onClose={() => setBook(false)} onBooked={() => { setBook(false); load() }} />}
    </>
  )
}
