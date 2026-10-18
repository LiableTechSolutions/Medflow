import { useApp, useT } from '../app/context'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Stethoscope } from 'lucide-react'
import { api, Appointment, Doctor, Encounter } from '../api'
import { Empty, fmtDate, PageHead, Status, today } from '../app/ui'
import { RegisterBooking } from '../app/patientForms'

export default function Opd() {
  const nav = useNavigate()
  const { user } = useApp()
  const [doctors, setDoctors] = useState<Doctor[]>([])
  // A login linked to a doctor profile starts on their own list.
  const [doc, setDoc] = useState<number | undefined>(user?.doctorId ?? undefined)
  const [appts, setAppts] = useState<Appointment[]>([])
  const [recent, setRecent] = useState<Encounter[]>([])
  const [registering, setRegistering] = useState<Appointment | null>(null)
  useEffect(() => { api.doctors().then(setDoctors); api.encounters().then(setRecent) }, [])
  const load = () => api.appointments(today(), doc).then(setAppts)
  useEffect(() => { load() }, [doc])

  const open = async (a: Appointment) => { const e = await api.openEncounter(a.id); nav('/app/opd/' + e.id) }
  const active = appts.filter(a => a.status !== 'CANCELLED' && a.status !== 'NO_SHOW')

  return (
    <>
      <PageHead title={useT()('page.opd')} sub="Today's consultation worklist">
        <select value={doc ?? ''} onChange={e => setDoc(e.target.value ? Number(e.target.value) : undefined)}>
          <option value="">All doctors</option>{doctors.map(d => <option key={d.id} value={d.id}>{d.id === user?.doctorId ? `My patients (${d.fullName})` : d.fullName}</option>)}
        </select>
      </PageHead>
      <div className="split">
        <div className="card">
          <div className="card-head"><h3>Worklist</h3><span className="badge">{active.length} patients</span></div>
          <table className="tbl">
            <thead><tr><th>Time</th><th>Patient</th><th>Doctor</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>
              {active.map(a => (
                <tr key={a.id}>
                  <td className="mono bold">{a.startTime}</td>
                  <td><b>{a.patientName}</b><div className="small muted">{a.registered ? a.uhid : <span className="badge warn">Not registered</span>}</div></td>
                  <td className="small">{a.doctorName}</td>
                  <td className="muted">{a.reason}</td>
                  <td><Status s={a.status} /></td>
                  <td className="right">{!a.registered ? <button className="btn sm accent" onClick={() => setRegistering(a)}>Register</button> : <button className={'btn sm ' + (a.status === 'COMPLETED' ? 'secondary' : '')} onClick={() => open(a)}>
                    <Stethoscope size={14} /> {a.status === 'COMPLETED' ? 'View' : a.status === 'IN_CONSULT' ? 'Resume' : 'Start'}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {active.length === 0 && <Empty text="No patients on the worklist." />}
        </div>
        <div className="card">
          <div className="card-head"><h3>Recent notes</h3></div>
          {recent.slice(0, 8).map(e => (
            <div key={e.id} className="token-row" style={{ cursor: 'pointer' }} onClick={() => nav('/app/opd/' + e.id)}>
              <div style={{ flex: 1 }}><b>{e.patientName}</b><div className="small muted">{e.diagnosis || 'No diagnosis yet'} · {fmtDate(e.visitAt)}</div></div>
              <Status s={e.status} />
            </div>
          ))}
          {recent.length === 0 && <Empty text="No notes yet." />}
        </div>
      </div>
      {registering && <RegisterBooking appt={registering} onClose={() => setRegistering(null)} onDone={() => { setRegistering(null); load() }} />}
    </>
  )
}
