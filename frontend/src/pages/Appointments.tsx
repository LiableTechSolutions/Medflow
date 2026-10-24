import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarPlus, ChevronLeft, ChevronRight, List, Columns3, UserCheck } from 'lucide-react'
import { api, Appointment, Doctor, Patient } from '../api'
import { useApp, useT } from '../app/context'
import { DataTable } from '../app/DataTable'
import { dateLocale, Modal, PageHead, PatientPicker, Status, today } from '../app/ui'
import { missing, RegisterBooking, Req, SamePhone, shown, useFieldRules } from '../app/patientForms'
import { WhatsAppButton } from '../app/whatsapp'
import { PhoneInput } from '../app/phone'

const SLOTS: string[] = []
for (let m = 9 * 60; m < 18 * 60; m += 30) SLOTS.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)

function shift(date: string, days: number) {
  const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + days); return d.toLocaleDateString('en-CA')
}

export function BookModal({ patient, doctorId, date, time, onClose, onBooked }: {
  patient?: Patient | null; doctorId?: number; date?: string; time?: string; onClose: () => void; onBooked: () => void
}) {
  const { toast } = useApp()
  const rules = useFieldRules('desk')
  const [who, setWho] = useState<'existing' | 'guest'>(patient ? 'existing' : 'guest')
  const [p, setP] = useState<Patient | null>(patient ?? null)
  const [g, setG] = useState({ name: '', phone: '', gender: '', age: '', email: '' })
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [doc, setDoc] = useState<number | undefined>(doctorId)
  const [d, setD] = useState(date ?? today())
  const [slots, setSlots] = useState<string[]>([])
  const [t, setT] = useState(time ?? '')
  const [reason, setReason] = useState('')
  useEffect(() => { api.doctors().then(l => { setDoctors(l.filter(x => x.active)); if (!doc && l[0]) setDoc(l[0].id) }) }, [])
  useEffect(() => { if (doc) api.slots(doc, d).then(s => { setSlots(s); if (t && !s.includes(t)) setT('') }) }, [doc, d])
  const save = async () => {
    if (!doc || !t) return toast('Choose doctor and time', true)
    if (who === 'existing' && !p) return toast('Search and choose the patient, or book by name', true)
    if (who === 'guest') {
      if (!g.name.trim()) return toast('Name is required', true)
      const miss = missing(rules, { phone: g.phone, gender: g.gender, age: g.age, email: g.email, reason },
        { phone: 'Mobile number', gender: 'Gender', age: 'Age', email: 'Email', reason: 'Reason for visit' })
      if (miss.length) return toast('Please fill in: ' + miss.join(', '), true)
    }
    try {
      const a = await api.book(who === 'existing'
        ? { patientId: p!.id, doctorId: doc, apptDate: d, startTime: t, reason }
        : { doctorId: doc, apptDate: d, startTime: t, reason, guestName: g.name, guestPhone: g.phone || undefined, guestGender: g.gender || undefined,
            guestAge: g.age === '' ? null : Number(g.age), guestEmail: g.email || undefined })
      toast(`Booked ${a.patientName} at ${t}`); onBooked()
    } catch (e) { toast((e as Error).message, true) }
  }
  const s = (k: string) => shown(rules, k)
  return (
    <Modal title="Book appointment" onClose={onClose} wide
      footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Confirm booking</button></>}>
      <div className="stack">
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button className={who === 'guest' ? 'active' : ''} onClick={() => setWho('guest')}>New / by name</button>
          <button className={who === 'existing' ? 'active' : ''} onClick={() => setWho('existing')}>Registered patient</button>
        </div>
        {who === 'existing' ? <PatientPicker value={p} onChange={setP} /> : (
          <div className="form-grid">
            <label className="field"><span>Name<span style={{ color: 'var(--bad)' }}> *</span></span><input autoFocus value={g.name} onChange={e => setG({ ...g, name: e.target.value })} /></label>
            {s('phone') && <label className="field"><span>Mobile number<Req rules={rules} k="phone" /></span><PhoneInput value={g.phone} onChange={v => setG({ ...g, phone: v })} /></label>}
            {s('gender') && <label className="field"><span>Gender<Req rules={rules} k="gender" /></span><select value={g.gender} onChange={e => setG({ ...g, gender: e.target.value })}>
              <option value="">Not given</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option></select></label>}
            {s('age') && <label className="field"><span>Age<Req rules={rules} k="age" /></span><input type="number" min={0} max={130} value={g.age} onChange={e => setG({ ...g, age: e.target.value })} /></label>}
            {s('email') && <label className="field"><span>Email<Req rules={rules} k="email" /></span><input value={g.email} onChange={e => setG({ ...g, email: e.target.value })} /></label>}
            <SamePhone phone={g.phone} onPick={x => { setP(x); setWho('existing') }} />
            <div className="full small muted">No patient record is created now — the person is registered when they arrive.</div>
          </div>
        )}
        <div className="form-grid">
          <label className="field">Doctor<select value={doc} onChange={e => setDoc(Number(e.target.value))}>
            {doctors.map(x => <option key={x.id} value={x.id}>{x.fullName} — {x.specialty}</option>)}</select></label>
          <label className="field">Date<input type="date" value={d} onChange={e => setD(e.target.value)} /></label>
          {s('reason') && <label className="field full"><span>Reason for visit<Req rules={rules} k="reason" /></span><input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Follow-up, fever" /></label>}
        </div>
        <div>
          <div className="small bold muted" style={{ marginBottom: 8 }}>Available slots ({slots.length})</div>
          <div className="row" style={{ gap: 6 }}>
            {slots.map(x => <button key={x} className={'btn sm ' + (t === x ? '' : 'secondary')} onClick={() => setT(x)}>{x}</button>)}
          </div>
        </div>
      </div>
    </Modal>
  )
}

export default function Appointments() {
  const nav = useNavigate()
  const { toast } = useApp()
  const [params, setParams] = useSearchParams()
  const [date, setDate] = useState(today())
  const [view, setView] = useState<'calendar' | 'list'>('calendar')
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [appts, setAppts] = useState<Appointment[]>([])
  const [book, setBook] = useState<{ doctorId?: number; time?: string } | null>(params.get('new') ? {} : null)
  const [sel, setSel] = useState<Appointment | null>(null)
  const [registering, setRegistering] = useState<Appointment | null>(null)

  const load = () => api.appointments(date).then(setAppts)
  useEffect(() => { api.doctors().then(l => setDoctors(l.filter(d => d.active))) }, [])
  useEffect(() => { load() }, [date])

  const cell = useMemo(() => {
    const m = new Map<string, Appointment[]>()
    appts.forEach(a => {
      const [h, mm] = a.startTime.split(':').map(Number)
      const slot = `${String(h).padStart(2, '0')}:${mm < 30 ? '00' : '30'}`
      const k = a.doctorId + '|' + slot
      m.set(k, [...(m.get(k) ?? []), a])
    })
    return m
  }, [appts])

  const setStatus = async (a: Appointment, s: string) => {
    try {
      const u = await api.apptStatus(a.id, s)
      toast(s === 'CHECKED_IN' ? `${a.patientName} checked in — queue token issued` : 'Status updated')
      setSel(u); load()
    } catch (e) { toast((e as Error).message, true) }
  }
  const startConsult = async (a: Appointment) => { const e = await api.openEncounter(a.id); nav('/app/opd/' + e.id) }
  const counts = appts.reduce<Record<string, number>>((m, a) => ({ ...m, [a.status]: (m[a.status] ?? 0) + 1 }), {})
  const label = new Date(date + 'T00:00:00').toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <>
      <PageHead title={useT()('page.appointments')} sub={`${appts.length} bookings · ${counts.COMPLETED ?? 0} completed · ${counts.CHECKED_IN ?? 0} checked in`}>
        <div className="seg">
          <button className={view === 'calendar' ? 'active' : ''} onClick={() => setView('calendar')}><Columns3 size={14} /></button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}><List size={14} /></button>
        </div>
        <button className="btn" onClick={() => setBook({})}><CalendarPlus size={16} /> New booking</button>
      </PageHead>
      <div className="card">
        <div className="card-head">
          <div className="row">
            <button className="icon-btn" onClick={() => setDate(shift(date, -1))}><ChevronLeft size={18} /></button>
            <button className="btn secondary sm" onClick={() => setDate(today())}>Today</button>
            <button className="icon-btn" onClick={() => setDate(shift(date, 1))}><ChevronRight size={18} /></button>
            <h3 style={{ marginLeft: 6 }}>{label}</h3>
          </div>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
        {view === 'calendar' ? (
          <div className="cal" style={{ gridTemplateColumns: `70px repeat(${doctors.length}, minmax(min(170px, 100%), 1fr))` }}>
            <div className="cal-col-head" style={{ borderLeft: 0 }} />
            {doctors.map(d => (
              <div className="cal-col-head" key={d.id}>
                <div className="row" style={{ gap: 8 }}><span className="dot" style={{ background: d.color }} /><b>{d.fullName}</b></div>
                <div className="small muted">{d.specialty}</div>
              </div>
            ))}
            {SLOTS.map(s => (
              <div key={s} style={{ display: 'contents' }}>
                <div className="cal-time">{s}</div>
                {doctors.map(d => {
                  const list = cell.get(d.id + '|' + s) ?? []
                  return (
                    <div key={d.id} className="cal-cell" onClick={() => !list.length && setBook({ doctorId: d.id, time: s })}>
                      {list.map(a => (
                        <div key={a.id} className="appt-chip" onClick={e => { e.stopPropagation(); setSel(a) }}
                          style={{ borderColor: d.color, background: `color-mix(in srgb, ${d.color} 12%, var(--surface))`, opacity: ['CANCELLED', 'NO_SHOW'].includes(a.status) ? .45 : 1, height: list.length > 1 ? '50%' : '100%' }}>
                          <b>{a.startTime}</b> {a.patientName}<div className="small muted">{a.status.replace('_', ' ').toLowerCase()}{!a.registered && ' · not registered'}</div>
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        ) : (
          <div style={{ padding: 12 }}>
            <DataTable rows={appts} rowKey={a => a.id} storageKey="appointments" exportName={`appointments_${date}`} onRowClick={setSel} emptyText="No appointments on this day."
              columns={[
                { key: 'startTime', label: 'Time', render: a => <b className="mono">{a.startTime}</b> },
                { key: 'patientName', label: 'Patient', render: a => <><b>{a.patientName}</b><div className="small muted">{a.registered ? a.uhid : <span className="badge warn">Not registered</span>}</div></> },
                { key: 'registered', label: 'Registered', type: 'enum', hidden: true, value: a => a.registered ? 'Yes' : 'No' },
                { key: 'phone', label: 'Phone', hidden: true },
                { key: 'doctorName', label: 'Doctor', type: 'enum', render: a => <span className="row small"><span className="dot" style={{ background: a.doctorColor }} />{a.doctorName}</span> },
                { key: 'reason', label: 'Reason' },
                { key: 'durationMin', label: 'Minutes', type: 'number', hidden: true },
                { key: 'source', label: 'Source', type: 'enum', render: a => <Status s={a.source} /> },
                { key: 'status', label: 'Status', type: 'enum', render: a => <Status s={a.status} /> },
              ]} />
          </div>
        )}
      </div>

      {registering && <RegisterBooking appt={registering} onClose={() => setRegistering(null)} onDone={a => { setRegistering(null); setSel(a); load() }} />}
      {book && <BookModal doctorId={book.doctorId} time={book.time} date={date} onClose={() => { setBook(null); setParams({}) }} onBooked={() => { setBook(null); load() }} />}
      {sel && (
        <Modal title={`${sel.startTime} · ${sel.patientName}`} onClose={() => setSel(null)}
          footer={<>
            <span style={{ marginRight: 'auto' }}><WhatsAppButton small phone={sel.phone} patientId={sel.patientId} context="appointment"
              vars={{ name: sel.patientName, doctor: sel.doctorName, date: new Date(sel.apptDate).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short' }), time: sel.startTime }} /></span>
            {sel.status === 'BOOKED' && <><button className="btn secondary" onClick={() => setStatus(sel, 'NO_SHOW')}>No-show</button><button className="btn secondary" onClick={() => setStatus(sel, 'CANCELLED')}>Cancel</button>
              {sel.registered ? <button className="btn accent" onClick={() => setStatus(sel, 'CHECKED_IN')}>Check in</button>
                : <button className="btn accent" onClick={() => { setRegistering(sel); setSel(null) }}><UserCheck size={15} /> Register &amp; check in</button>}</>}
            {sel.registered && ['BOOKED', 'CHECKED_IN', 'IN_CONSULT'].includes(sel.status) && <button className="btn" onClick={() => startConsult(sel)}>{sel.status === 'IN_CONSULT' ? 'Resume consult' : 'Start consult'}</button>}
            {!sel.registered && sel.status !== 'BOOKED' && <button className="btn" onClick={() => { setRegistering(sel); setSel(null) }}><UserCheck size={15} /> Register patient</button>}
          </>}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="row"><Status s={sel.status} /><Status s={sel.source} /></div>
            <div><span className="muted">Doctor:</span> {sel.doctorName}</div>
            {sel.registered
              ? <div><span className="muted">Patient:</span> {sel.patientName} ({sel.uhid}) · {sel.phone ?? 'no mobile'}</div>
              : <div className="alert warn small"><UserCheck size={16} /><div><b>{sel.patientName}</b> is not registered yet
                {sel.guestAge ? ` · ${sel.guestAge}y` : ''}{sel.guestGender ? ` · ${sel.guestGender}` : ''} · {sel.phone ?? 'no mobile'}.
                {sel.familyMatches ? ` ${sel.familyMatches} patient${sel.familyMatches > 1 ? 's' : ''} already on this number.` : ''} They are registered when they arrive.</div></div>}
            <div><span className="muted">Reason:</span> {sel.reason || '—'}</div>
            {sel.registered && <button className="btn secondary sm" style={{ alignSelf: 'flex-start' }} onClick={() => nav('/app/patients/' + sel.patientId)}>Open patient record</button>}
          </div>
        </Modal>
      )}
    </>
  )
}
