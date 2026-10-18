import { useEffect, useState } from 'react'
import { CheckCircle2, UserPlus, Users } from 'lucide-react'
import { api, Appointment, FieldMode, FieldRule, Patient, PatientInput } from '../api'
import { useApp } from './context'
import { age, initials, Modal } from './ui'

export const RELATIONS: Record<string, string> = {
  SELF: 'Head of family', SPOUSE: 'Spouse', CHILD: 'Child', PARENT: 'Parent', SIBLING: 'Sibling', OTHER: 'Other relative',
}

// ---- field rules (Settings → Patient & booking fields) ----

let cache: Promise<Record<string, FieldRule[]>> | null = null
/** Forget cached rules after an admin changes them. */
export function invalidateFieldRules() { cache = null }

/** Field modes for a form ("booking" | "desk" | "patient"); everything is optional until loaded. */
export function useFieldRules(form: string): Record<string, FieldMode> {
  const [rules, setRules] = useState<Record<string, FieldMode>>({})
  useEffect(() => {
    if (!cache) cache = api.fields().catch(() => ({}))
    cache.then(all => setRules(Object.fromEntries((all[form] ?? []).map(f => [f.key, f.mode]))))
  }, [form])
  return rules
}

export const shown = (rules: Record<string, FieldMode>, key: string) => rules[key] !== 'HIDDEN'
export const Req = ({ rules, k }: { rules: Record<string, FieldMode>; k: string }) =>
  rules[k] === 'REQUIRED' ? <span style={{ color: 'var(--bad)' }}> *</span> : <span className="small muted"> (optional)</span>

/** Client-side check mirroring the server rules; returns the labels of missing required fields. */
export function missing(rules: Record<string, FieldMode>, values: Record<string, unknown>, labels: Record<string, string>) {
  return Object.entries(rules).filter(([k, m]) => m === 'REQUIRED' && (values[k] === undefined || values[k] === null || String(values[k]).trim() === ''))
    .map(([k]) => labels[k] ?? k)
}

// ---- people on the same mobile number ----

/** Shows who already uses a mobile number and lets the user pick one or add the new person to that family. */
export function SamePhone({ phone, excludeId, onPick, familyOf, relation, onFamily }: {
  phone?: string; excludeId?: number
  onPick?: (p: Patient) => void
  familyOf?: number | null; relation?: string; onFamily?: (familyOf: number | null, relation: string) => void
}) {
  const [list, setList] = useState<Patient[]>([])
  useEffect(() => {
    const digits = (phone ?? '').replace(/\D/g, '')
    if (digits.length < 10) { setList([]); return }
    const t = setTimeout(() => api.patientsByPhone(phone!).then(l => setList(l.filter(p => p.id !== excludeId))).catch(() => setList([])), 250)
    return () => clearTimeout(t)
  }, [phone, excludeId])
  if (!list.length) return null
  const family = list.find(p => p.familyName)?.familyName
  return (
    <div className="full alert info" style={{ alignItems: 'flex-start' }}>
      <Users size={18} />
      <div style={{ flex: 1 }}>
        <b>{list.length === 1 ? '1 person already uses this number' : `${list.length} people already use this number`}{family ? ` · ${family}` : ''}</b>
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          {list.map(p => (
            <div key={p.id} className="row" style={{ gap: 8 }}>
              <div className="avatar" style={{ width: 28, height: 28, fontSize: 11 }}>{initials(p.fullName)}</div>
              <div style={{ flex: 1 }}><b>{p.fullName}</b> <span className="small muted">{p.uhid} · {p.gender} {age(p.dob)}{p.relation ? ` · ${RELATIONS[p.relation]}` : ''}</span></div>
              {onPick && <button className="btn sm secondary" onClick={() => onPick(p)}>This is them</button>}
            </div>
          ))}
        </div>
        {onFamily && (
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!familyOf}
              onChange={e => onFamily(e.target.checked ? list[0].id : null, relation ?? 'CHILD')} /> Add as a family member of</label>
            <select value={familyOf ?? list[0].id} disabled={!familyOf} onChange={e => onFamily(Number(e.target.value), relation ?? 'CHILD')}>
              {list.map(p => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select>
            <span>as</span>
            <select value={relation ?? 'CHILD'} disabled={!familyOf} onChange={e => onFamily(familyOf ?? list[0].id, e.target.value)}>
              {Object.entries(RELATIONS).filter(([k]) => k !== 'SELF').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </div>
        )}
      </div>
    </div>
  )
}

// ---- patient editor ----

const LABELS: Record<string, string> = {
  phone: 'Mobile number', gender: 'Gender', dob: 'Date of birth / age', email: 'Email', bloodGroup: 'Blood group', address: 'Address',
  city: 'City', pincode: 'PIN code', allergies: 'Known allergies', abhaNo: 'ABHA number', emergencyContact: 'Emergency contact',
  idProof: 'ID proof', referredBy: 'Referred by',
}

export function patientMissing(rules: Record<string, FieldMode>, f: PatientInput) {
  return missing(rules, {
    ...f, dob: f.dob || (f.age ?? ''), emergencyContact: f.emergencyPhone || f.emergencyName,
  }, LABELS)
}

/** The registration fields, following the workspace's field rules. Phone is omitted when editing (changed via the family card). */
export function PatientFields({ f, set, rules, editing, excludeId }: {
  f: PatientInput; set: (patch: Partial<PatientInput>) => void; rules: Record<string, FieldMode>; editing?: boolean; excludeId?: number
}) {
  const s = (k: string) => shown(rules, k)
  return (
    <div className="form-grid">
      <label className="field full"><span>Full name<span style={{ color: 'var(--bad)' }}> *</span></span>
        <input autoFocus value={f.fullName ?? ''} onChange={e => set({ fullName: e.target.value })} /></label>
      {s('phone') && !editing && <>
        <label className="field"><span>Mobile number<Req rules={rules} k="phone" /></span>
          <input inputMode="tel" placeholder="10-digit mobile" value={f.phone ?? ''} onChange={e => set({ phone: e.target.value })} /></label>
        <div className="field small muted" style={{ alignSelf: 'end' }}>One number can be shared by a whole family.</div>
        <SamePhone phone={f.phone} excludeId={excludeId} familyOf={f.familyOf} relation={f.relation ?? undefined}
          onFamily={(familyOf, relation) => set({ familyOf, relation })} />
      </>}
      {s('gender') && <label className="field"><span>Gender<Req rules={rules} k="gender" /></span><select value={f.gender ?? ''} onChange={e => set({ gender: e.target.value })}>
        <option value="">Not given</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option></select></label>}
      {s('dob') && <div className="field"><span>Date of birth or age<Req rules={rules} k="dob" /></span>
        <div className="row" style={{ gap: 6 }}>
          <input type="date" style={{ flex: 1 }} value={f.dob ?? ''} onChange={e => set({ dob: e.target.value, age: null })} />
          <input type="number" min={0} max={130} placeholder="Age" style={{ width: 80 }} value={f.age ?? ''}
            onChange={e => set({ age: e.target.value === '' ? null : Number(e.target.value), dob: '' })} />
        </div></div>}
      {s('email') && <label className="field"><span>Email<Req rules={rules} k="email" /></span><input value={f.email ?? ''} onChange={e => set({ email: e.target.value })} /></label>}
      {s('bloodGroup') && <label className="field"><span>Blood group<Req rules={rules} k="bloodGroup" /></span><select value={f.bloodGroup ?? ''} onChange={e => set({ bloodGroup: e.target.value })}>
        <option value="">Unknown</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(b => <option key={b}>{b}</option>)}</select></label>}
      {s('allergies') && <label className="field"><span>Known allergies<Req rules={rules} k="allergies" /></span><input placeholder="e.g. Penicillin" value={f.allergies ?? ''} onChange={e => set({ allergies: e.target.value })} /></label>}
      {s('address') && <label className="field full"><span>Address<Req rules={rules} k="address" /></span><input value={f.address ?? ''} onChange={e => set({ address: e.target.value })} /></label>}
      {s('city') && <label className="field"><span>City<Req rules={rules} k="city" /></span><input value={f.city ?? ''} onChange={e => set({ city: e.target.value })} /></label>}
      {s('pincode') && <label className="field"><span>PIN code<Req rules={rules} k="pincode" /></span><input inputMode="numeric" value={f.pincode ?? ''} onChange={e => set({ pincode: e.target.value })} /></label>}
      {s('abhaNo') && <label className="field"><span>ABHA number<Req rules={rules} k="abhaNo" /></span><input placeholder="14-digit ABHA" value={f.abhaNo ?? ''} onChange={e => set({ abhaNo: e.target.value })} /></label>}
      {s('idProof') && <label className="field"><span>ID proof<Req rules={rules} k="idProof" /></span><input placeholder="e.g. Aadhaar ending 1234" value={f.idProof ?? ''} onChange={e => set({ idProof: e.target.value })} /></label>}
      {s('emergencyContact') && <>
        <label className="field"><span>Emergency contact name<Req rules={rules} k="emergencyContact" /></span><input value={f.emergencyName ?? ''} onChange={e => set({ emergencyName: e.target.value })} /></label>
        <label className="field">Emergency contact phone<input inputMode="tel" value={f.emergencyPhone ?? ''} onChange={e => set({ emergencyPhone: e.target.value })} /></label>
      </>}
      {s('referredBy') && <label className="field"><span>Referred by<Req rules={rules} k="referredBy" /></span><input placeholder="Doctor, camp, friend…" value={f.referredBy ?? ''} onChange={e => set({ referredBy: e.target.value })} /></label>}
      {editing && <div className="field full small muted">To change or remove the mobile number, use <b>Family &amp; contact</b> on the patient record — the change is logged.</div>}
    </div>
  )
}

/** Register or edit a patient (modal). */
export function PatientForm({ initial, onSaved, onClose, preset }: {
  initial?: Patient; onSaved: (p: Patient) => void; onClose: () => void; preset?: PatientInput
}) {
  const { toast } = useApp()
  const rules = useFieldRules('patient')
  const [f, setF] = useState<PatientInput>(initial ? { ...initial } : { fullName: '', ...preset })
  const save = async () => {
    if (!f.fullName?.trim()) return toast('Name is required', true)
    const miss = patientMissing(rules, initial ? { ...f, phone: initial.phone } : f)
    if (miss.length) return toast('Please fill in: ' + miss.join(', '), true)
    try {
      const body = { ...f, dob: f.dob || undefined }
      const p = initial ? await api.updatePatient(initial.id, body) : await api.addPatient(body)
      toast(initial ? 'Patient updated' : `Registered ${p.fullName} · ${p.uhid}${p.familyName ? ' · ' + p.familyName : ''}`)
      onSaved(p)
    } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title={initial ? 'Edit patient' : 'Register new patient'} onClose={onClose} wide
      footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>{initial ? 'Save changes' : 'Register patient'}</button></>}>
      <PatientFields f={f} set={patch => setF(x => ({ ...x, ...patch }))} rules={rules} editing={!!initial} excludeId={initial?.id} />
    </Modal>
  )
}

// ---- register a booking at check-in ----

/** Links a booking to an existing patient (same mobile or name) or registers a new one, then optionally checks in. */
export function RegisterBooking({ appt, onClose, onDone }: { appt: Appointment; onClose: () => void; onDone: (a: Appointment) => void }) {
  const { toast } = useApp()
  const rules = useFieldRules('patient')
  const [m, setM] = useState<{ samePhone: Patient[]; sameName: Patient[] } | null>(null)
  const [mode, setMode] = useState<'pick' | 'new'>('pick')
  const [f, setF] = useState<PatientInput>({ fullName: appt.patientName, phone: appt.phone ?? '', gender: appt.guestGender ?? '', age: appt.guestAge ?? null, email: appt.guestEmail ?? '' })
  const [checkIn, setCheckIn] = useState(appt.status === 'BOOKED')
  useEffect(() => {
    api.apptMatches(appt.id).then(r => { setM(r); if (!r.samePhone.length && !r.sameName.length) setMode('new') })
  }, [appt.id])
  const link = async (patientId: number) => {
    try { const a = await api.registerAppt(appt.id, { patientId, checkIn }); toast(checkIn ? `${a.patientName} linked and checked in — token issued` : 'Booking linked'); onDone(a) }
    catch (e) { toast((e as Error).message, true) }
  }
  const create = async () => {
    const miss = patientMissing(rules, f)
    if (!f.fullName?.trim()) return toast('Name is required', true)
    if (miss.length) return toast('Please fill in: ' + miss.join(', '), true)
    try {
      const a = await api.registerAppt(appt.id, { patient: { ...f, dob: f.dob || undefined }, checkIn })
      toast(`${a.patientName} registered (${a.uhid})${checkIn ? ' and checked in' : ''}`); onDone(a)
    } catch (e) { toast((e as Error).message, true) }
  }
  const candidates = m ? [...m.samePhone, ...m.sameName] : []
  return (
    <Modal title={`Register ${appt.patientName}`} onClose={onClose} wide
      footer={<>
        <label className="row" style={{ gap: 6, marginRight: 'auto' }}><input type="checkbox" checked={checkIn} disabled={appt.status !== 'BOOKED'} onChange={e => setCheckIn(e.target.checked)} /> Check in and issue a queue token</label>
        <button className="btn secondary" onClick={onClose}>Cancel</button>
        {mode === 'new' && <button className="btn" onClick={create}><UserPlus size={15} /> Register &amp; link</button>}
      </>}>
      <div className="stack">
        <div className="small muted">Booked {appt.source === 'ONLINE' ? 'online' : 'at the desk'} for {appt.startTime} with {appt.doctorName}
          {appt.phone ? <> · mobile <span className="mono">{appt.phone}</span></> : ' · no mobile given'}{appt.reason ? ` · ${appt.reason}` : ''}</div>
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button className={mode === 'pick' ? 'active' : ''} onClick={() => setMode('pick')} disabled={!candidates.length}>Existing patient ({candidates.length})</button>
          <button className={mode === 'new' ? 'active' : ''} onClick={() => setMode('new')}>New patient</button>
        </div>
        {mode === 'pick' && m && (
          <div className="stack" style={{ gap: 8 }}>
            {m.samePhone.length > 0 && <div className="small bold muted">On the same mobile number{m.samePhone.find(p => p.familyName)?.familyName ? ` · ${m.samePhone.find(p => p.familyName)!.familyName}` : ''}</div>}
            {m.samePhone.map(p => <Candidate key={p.id} p={p} onPick={() => link(p.id)} />)}
            {m.sameName.length > 0 && <div className="small bold muted" style={{ marginTop: 6 }}>Similar names</div>}
            {m.sameName.map(p => <Candidate key={p.id} p={p} onPick={() => link(p.id)} />)}
            <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setMode('new')}><UserPlus size={14} /> None of these — register a new patient</button>
          </div>
        )}
        {mode === 'new' && <PatientFields f={f} set={patch => setF(x => ({ ...x, ...patch }))} rules={rules} />}
      </div>
    </Modal>
  )
}

function Candidate({ p, onPick }: { p: Patient; onPick: () => void }) {
  return (
    <div className="card row" style={{ padding: '10px 12px', gap: 10 }}>
      <div className="avatar">{initials(p.fullName)}</div>
      <div style={{ flex: 1 }}>
        <b>{p.fullName}</b> {p.relation && <span className="badge">{RELATIONS[p.relation]}</span>}
        <div className="small muted">{p.uhid} · {p.gender} {age(p.dob)} · {p.phone ?? 'no mobile'}{p.city ? ` · ${p.city}` : ''}</div>
      </div>
      <button className="btn sm" onClick={onPick}><CheckCircle2 size={14} /> This is them</button>
    </div>
  )
}
