import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { History, Link2, Phone, PhoneOff, Scissors, UserPlus, Users } from 'lucide-react'
import { api, FamilyView, Patient } from '../api'
import { useApp } from '../app/context'
import { PatientForm, RELATIONS } from '../app/patientForms'
import { age, fmtDate, initials, Modal, PatientPicker } from '../app/ui'

type Dialog = 'phone' | 'separate' | 'add' | 'link' | null

/** Mobile number and family of a patient: shared numbers, members, number changes and separation, with history. */
export function FamilyCard({ patientId, onChanged }: { patientId: number; onChanged: () => void }) {
  const nav = useNavigate()
  const { toast, can } = useApp()
  const edit = can('PAT', 'edit')
  const [v, setV] = useState<FamilyView | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [showLog, setShowLog] = useState(false)
  const load = () => api.family(patientId).then(setV)
  useEffect(() => { load() }, [patientId])
  if (!v) return null
  const p = v.patient
  const others = v.members.filter(m => m.id !== p.id)
  const sharing = others.filter(m => m.phone && m.phone === p.phone)
  const done = (msg: string) => (r: FamilyView) => { setV(r); setDialog(null); toast(msg); onChanged() }
  const fail = (e: unknown) => toast((e as Error).message, true)

  return (
    <div className="card">
      <div className="card-head"><h3><Users size={16} style={{ verticalAlign: -3 }} /> Family &amp; contact</h3>
        {p.familyName && <span className="badge primary">{p.familyName}</span>}</div>
      <div className="card-pad stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 8 }}>
          <Phone size={16} className="muted" />
          {p.phone ? <b className="mono">{p.phone}</b> : <span className="muted">No mobile number</span>}
          {sharing.length > 0 && <span className="small muted">shared with {sharing.length} family member{sharing.length > 1 ? 's' : ''}</span>}
        </div>
        {edit && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn secondary sm" onClick={() => setDialog('phone')}><Phone size={13} /> {p.phone ? 'Change number' : 'Add number'}</button>
            {p.phone && <button className="btn secondary sm" onClick={() => {
              if (confirm(`Remove ${p.phone} from ${p.fullName}?`)) api.changePhone(p.id, '', 'ONE').then(done('Mobile number removed')).catch(fail)
            }}><PhoneOff size={13} /> Remove</button>}
          </div>
        )}

        <div className="small bold muted">{p.familyId ? 'Family members' : 'Family'}</div>
        {p.familyId ? (
          <div className="stack" style={{ gap: 6 }}>
            {v.members.map(m => (
              <div key={m.id} className="row" style={{ gap: 8, cursor: m.id === p.id ? 'default' : 'pointer' }} onClick={() => m.id !== p.id && nav('/app/patients/' + m.id)}>
                <div className="avatar" style={{ width: 28, height: 28, fontSize: 11 }}>{initials(m.fullName)}</div>
                <div style={{ flex: 1, minWidth: 0 }}><b>{m.fullName}</b>{m.id === p.id && <span className="small muted"> (this patient)</span>}
                  <div className="small muted">{m.relation ? RELATIONS[m.relation] : ''} · {m.gender} {age(m.dob)} · {m.phone ?? 'no mobile'}</div></div>
              </div>
            ))}
          </div>
        ) : <div className="small muted">Not part of a family yet.</div>}

        {v.samePhone.length > 0 && (
          <div className="alert info small" style={{ alignItems: 'flex-start' }}><Users size={14} />
            <div>Also on this number: {v.samePhone.map(s => s.fullName).join(', ')}.
              {edit && <> <button className="btn ghost sm" onClick={() => setDialog('link')}>Group as a family</button></>}</div></div>
        )}

        {edit && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={() => setDialog('add')}><UserPlus size={13} /> Add family member</button>
            <button className="btn secondary sm" onClick={() => setDialog('link')}><Link2 size={13} /> Link existing patient</button>
            {p.familyId && <button className="btn secondary sm" onClick={() => setDialog('separate')}><Scissors size={13} /> Separate from family</button>}
          </div>
        )}

        {v.log.length > 0 && (
          <div>
            <button className="btn ghost sm" onClick={() => setShowLog(s => !s)}><History size={13} /> Change history ({v.log.length})</button>
            {showLog && (
              <div className="stack small" style={{ gap: 6, marginTop: 6 }}>
                {v.log.map((l, i) => (
                  <div key={i} className="muted">
                    <b style={{ color: 'var(--text)' }}>{fmtDate(l.changed_at)}</b> · {l.changed_by ?? 'System'}:{' '}
                    {l.field === 'phone' ? <>mobile {l.old_value ?? '—'} → {l.new_value ?? 'removed'}</> : <>family {l.old_value ?? '—'} → {l.new_value ?? 'none'}</>}
                    {l.note && <> · {l.note}</>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {dialog === 'phone' && <PhoneDialog p={p} sharing={sharing} onClose={() => setDialog(null)}
        onSave={(phone, scope, note) => api.changePhone(p.id, phone, scope, note).then(done('Mobile number updated')).catch(fail)} />}
      {dialog === 'separate' && <SeparateDialog p={p} onClose={() => setDialog(null)}
        onSave={(phone, note) => api.separate(p.id, phone, note).then(done(`${p.fullName} separated from the family`)).catch(fail)} />}
      {dialog === 'link' && <LinkDialog p={p} suggestions={v.samePhone} onClose={() => setDialog(null)}
        onSave={(other, relation) => api.joinFamily(other, p.id, relation).then(() => { load(); setDialog(null); toast('Added to the family'); onChanged() }).catch(fail)} />}
      {dialog === 'add' && <PatientForm preset={{ phone: p.phone ?? '', familyOf: p.id, relation: 'CHILD', city: p.city, address: p.address }}
        onClose={() => setDialog(null)} onSaved={() => { setDialog(null); load(); onChanged() }} />}
    </div>
  )
}

function PhoneDialog({ p, sharing, onClose, onSave }: {
  p: Patient; sharing: Patient[]; onClose: () => void; onSave: (phone: string, scope: 'ONE' | 'FAMILY', note: string) => void
}) {
  const [phone, setPhone] = useState(p.phone ?? '')
  const [scope, setScope] = useState<'ONE' | 'FAMILY'>('ONE')
  const [note, setNote] = useState('')
  return (
    <Modal title={p.phone ? 'Change mobile number' : 'Add mobile number'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={() => onSave(phone, scope, note)}>Save</button></>}>
      <div className="form-grid">
        <label className="field full">New mobile number<input autoFocus inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></label>
        {sharing.length > 0 && (
          <div className="field full">Apply to
            <label className="row" style={{ gap: 6, marginTop: 6 }}><input type="radio" checked={scope === 'ONE'} onChange={() => setScope('ONE')} /> Only {p.fullName}</label>
            <label className="row" style={{ gap: 6 }}><input type="radio" checked={scope === 'FAMILY'} onChange={() => setScope('FAMILY')} />
              Everyone in the family on {p.phone} ({[p, ...sharing].map(x => x.fullName.split(' ')[0]).join(', ')})</label>
          </div>
        )}
        <label className="field full"><span>Reason <span className="small muted">(optional, kept in the history)</span></span><input value={note} placeholder="e.g. Patient changed SIM" onChange={e => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  )
}

function SeparateDialog({ p, onClose, onSave }: { p: Patient; onClose: () => void; onSave: (phone: string | null | undefined, note: string) => void }) {
  const [opt, setOpt] = useState<'keep' | 'own' | 'none'>('own')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  return (
    <Modal title={`Separate ${p.fullName} from the ${p.familyName ?? 'family'}`} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => onSave(opt === 'keep' ? undefined : opt === 'none' ? null : phone, note)}>Separate</button></>}>
      <div className="stack">
        <div className="small muted">{p.fullName} keeps all their records (visits, bills, reports). Only the family link changes.</div>
        <label className="row" style={{ gap: 6 }}><input type="radio" checked={opt === 'own'} onChange={() => setOpt('own')} /> Give them their own mobile number</label>
        {opt === 'own' && <input autoFocus inputMode="tel" placeholder="Their own mobile" value={phone} onChange={e => setPhone(e.target.value)} />}
        <label className="row" style={{ gap: 6 }}><input type="radio" checked={opt === 'keep'} onChange={() => setOpt('keep')} /> Keep the current number {p.phone ? `(${p.phone})` : ''}</label>
        <label className="row" style={{ gap: 6 }}><input type="radio" checked={opt === 'none'} onChange={() => setOpt('none')} /> No mobile number</label>
        <label className="field"><span>Reason <span className="small muted">(optional)</span></span><input value={note} placeholder="e.g. Moved out, now an adult" onChange={e => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  )
}

function LinkDialog({ p, suggestions, onClose, onSave }: {
  p: Patient; suggestions: Patient[]; onClose: () => void; onSave: (otherId: number, relation: string) => void
}) {
  const [other, setOther] = useState<Patient | null>(suggestions[0] ?? null)
  const [relation, setRelation] = useState('CHILD')
  return (
    <Modal title={`Add a patient to ${p.familyName ?? p.fullName + "'s family"}`} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={!other} onClick={() => other && onSave(other.id, relation)}>Add to family</button></>}>
      <div className="stack">
        {suggestions.length > 0 && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="small muted">Same number:</span>{suggestions.map(s => <button key={s.id} className={'btn sm ' + (other?.id === s.id ? '' : 'secondary')} onClick={() => setOther(s)}>{s.fullName}</button>)}</div>}
        <PatientPicker value={other} onChange={setOther} />
        <label className="field">Relation to {p.fullName}'s family<select value={relation} onChange={e => setRelation(e.target.value)}>
          {Object.entries(RELATIONS).filter(([k]) => k !== 'SELF').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <div className="small muted">If they have no mobile number, they get this family's number.</div>
      </div>
    </Modal>
  )
}
