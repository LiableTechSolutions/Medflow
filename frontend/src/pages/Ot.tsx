import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, CalendarClock, CheckCircle2, Clock, FileText, HeartPulse, Pencil, Plus, Printer, Receipt, Scissors, ShieldCheck, Siren, Trash2, XCircle,
} from 'lucide-react'
import { api, Doctor, OtCase, OtCaseInput, OtDashboard, OtDetail, OtNotes, OtProcedure, OtSettings, OtTheatre, Patient } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { DEFAULT_OT_SETTINGS, printOt } from '../app/otPrint'
import { age, fmtDate, fmtTime, Modal, money, PageHead, PatientPicker, Stat, today } from '../app/ui'
import OtSetup from './OtSetup'

export const OT_FLOW = ['SCHEDULED', 'PRE_OP', 'IN_OT', 'STARTED', 'ENDED', 'RECOVERY', 'DONE']
const NEXT: Record<string, string> = { SCHEDULED: 'PRE_OP', PRE_OP: 'IN_OT', IN_OT: 'STARTED', STARTED: 'ENDED', ENDED: 'RECOVERY', RECOVERY: 'DONE' }
const THEATRE_TONE: Record<string, string> = { FREE: '#15803d', IN_USE: '#b91c1c', CLEANING: '#b45309', BLOCKED: '#64748b' }
const localInput = (iso?: string) => {
  const d = iso ? new Date(iso) : new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const lower = (s: string) => s.replace(/_/g, ' ').toLowerCase()

/** The hospital's OT set-up (defaults until loaded). */
export function useOtSettings(): [OtSettings, () => void] {
  const [s, setS] = useState<OtSettings>(DEFAULT_OT_SETTINGS)
  const load = () => { api.ot.settings().then(setS).catch(() => {}) }
  useEffect(load, [])
  return [s, load]
}

function useStage() {
  const { t } = useApp()
  return (s: string) => t('ot.stage.' + s, s.charAt(0) + lower(s).slice(1))
}

// ------------------------------------------------------------------ schedule / edit dialog

export function ScheduleSurgery({ existing, preset, onClose, onDone }: {
  existing?: OtCase; preset?: { patient?: Patient | null; admissionId?: number; date?: string; theatreId?: number }
  onClose: () => void; onDone: (d: OtDetail) => void
}) {
  const { toast, user, t } = useApp()
  const [settings] = useOtSettings()
  const [patient, setPatient] = useState<Patient | null>(preset?.patient ?? null)
  const [theatres, setTheatres] = useState<OtTheatre[]>([])
  const [procedures, setProcedures] = useState<OtProcedure[]>([])
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [f, setF] = useState<OtCaseInput>(existing ? {
    theatreId: existing.theatreId, procedureId: existing.procedureId ?? null, procedureName: existing.procedureName, surgeonId: existing.surgeonId,
    assistantId: existing.assistantId ?? null, anaesthetistId: existing.anaesthetistId ?? null, team: existing.team ?? '', anaesthesia: existing.anaesthesia ?? '',
    priority: existing.priority, scheduledAt: localInput(existing.scheduledAt), durationMin: existing.durationMin, preOpDiagnosis: existing.preOpDiagnosis ?? '',
  } : {
    theatreId: preset?.theatreId, priority: 'ELECTIVE', surgeonId: user?.doctorId ?? undefined, admissionId: preset?.admissionId ?? null,
    scheduledAt: (preset?.date ?? today()) + 'T' + String(Math.min(18, new Date().getHours() + 1)).padStart(2, '0') + ':00', durationMin: 60,
  })
  useEffect(() => {
    api.ot.theatres().then(x => { setTheatres(x.filter(y => y.active)); if (!f.theatreId && x[0]) setF(y => ({ ...y, theatreId: x[0].id })) })
    api.ot.procedures().then(p => setProcedures(p.filter(x => x.active)))
    api.doctors().then(d => { setDoctors(d.filter(x => x.active)); if (!f.surgeonId && d[0]) setF(x => ({ ...x, surgeonId: x.surgeonId ?? d[0].id })) })
  }, [])
  const set = (patch: Partial<OtCaseInput>) => setF(x => ({ ...x, ...patch }))
  const pickProcedure = (id: number | null) => {
    const p = procedures.find(x => x.id === id)
    set({ procedureId: id, procedureName: p?.name ?? f.procedureName, durationMin: p?.durationMin ?? f.durationMin, anaesthesia: p?.anaesthesia ?? f.anaesthesia })
  }
  const save = async () => {
    if (!existing && !patient) return toast('Choose the patient', true)
    if (!f.procedureId && !f.procedureName?.trim()) return toast('Choose a procedure or type its name', true)
    try {
      const body = { ...f, patientId: patient?.id, scheduledAt: f.scheduledAt + ':00' }
      const d = existing ? await api.ot.update(existing.id, body) : await api.ot.create(body)
      toast(existing ? 'Case updated' : `Surgery scheduled · ${d.case.caseNo}`); onDone(d)
    } catch (e) { toast((e as Error).message, true) }
  }
  const doctorOptions = (empty: string) => [<option key="" value="">{empty}</option>, ...doctors.map(d => <option key={d.id} value={d.id}>{d.fullName} — {d.specialty}</option>)]
  return (
    <Modal title={existing ? `${t('ot.reschedule', 'Reschedule')} ${existing.caseNo}` : t('ot.schedule', 'Schedule surgery')} wide onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>{existing ? 'Save' : t('ot.schedule', 'Schedule surgery')}</button></>}>
      <div className="stack">
        {existing ? <div className="row"><b>{existing.patientName}</b><span className="muted">{existing.uhid}</span></div> : <PatientPicker value={patient} onChange={setPatient} />}
        {patient?.allergies && <div className="alert bad small"><AlertTriangle size={14} /> {t('ot.allergy', 'Allergy')}: {patient.allergies}</div>}
        <div className="form-grid">
          <label className="field">{t('ot.procedure', 'Procedure')}<select value={f.procedureId ?? ''} onChange={e => pickProcedure(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Other (type below)</option>
            {[...new Set(procedures.map(p => p.specialty))].map(s => <optgroup key={s} label={s}>{procedures.filter(p => p.specialty === s).map(p =>
              <option key={p.id} value={p.id}>{p.name} · {p.durationMin} min</option>)}</optgroup>)}</select></label>
          <label className="field">Procedure name (as recorded)<input value={f.procedureName ?? ''} onChange={e => set({ procedureName: e.target.value })} /></label>
          <label className="field">{t('ot.theatre', 'Theatre')}<select value={f.theatreId ?? ''} onChange={e => set({ theatreId: Number(e.target.value) })}>
            {theatres.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className="field">{t('ot.priority', 'Priority')}<select value={f.priority} onChange={e => set({ priority: e.target.value })}>
            <option value="ELECTIVE">{t('ot.elective', 'Elective')}</option><option value="EMERGENCY">{t('ot.emergency', 'Emergency')}</option></select></label>
          <label className="field">{t('ot.dateTime', 'Date & time')}<input type="datetime-local" value={f.scheduledAt} onChange={e => set({ scheduledAt: e.target.value })} /></label>
          <label className="field">{t('ot.duration', 'Expected duration (minutes)')}<input type="number" min={5} step={5} value={f.durationMin} onChange={e => set({ durationMin: Number(e.target.value) })} /></label>
          <label className="field">{t('ot.surgeon', 'Surgeon')}<select value={f.surgeonId ?? ''} onChange={e => set({ surgeonId: Number(e.target.value) })}>{doctorOptions('Choose surgeon')}</select></label>
          <label className="field">{t('ot.assistant', 'Assistant surgeon')}<select value={f.assistantId ?? ''} onChange={e => set({ assistantId: e.target.value ? Number(e.target.value) : null })}>{doctorOptions('None')}</select></label>
          <label className="field">{t('ot.anaesthetist', 'Anaesthetist')}<select value={f.anaesthetistId ?? ''} onChange={e => set({ anaesthetistId: e.target.value ? Number(e.target.value) : null })}>{doctorOptions('None')}</select></label>
          <label className="field">{t('ot.anaesthesia', 'Anaesthesia')}<select value={f.anaesthesia ?? ''} onChange={e => set({ anaesthesia: e.target.value })}>
            <option value="">Not decided</option>{[...new Set([...settings.anaesthesiaTypes, ...(f.anaesthesia ? [f.anaesthesia] : [])])].map(a => <option key={a}>{a}</option>)}</select></label>
          <label className="field full">{t('ot.team', 'OT team')}<input placeholder="e.g. Sr. Anita (scrub), Br. Joseph (circulating)" value={f.team ?? ''} onChange={e => set({ team: e.target.value })} /></label>
          <label className="field full">{t('ot.preOpDiagnosis', 'Pre-operative diagnosis')}<input value={f.preOpDiagnosis ?? ''} onChange={e => set({ preOpDiagnosis: e.target.value })} /></label>
        </div>
        {!existing && <div className="small muted">If the patient is admitted, charges are added to their IPD bill; otherwise a day-care invoice is raised.</div>}
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ today's board

function Board({ onSchedule }: { onSchedule: (date: string) => void }) {
  const nav = useNavigate()
  const { toast, can, cfg, t } = useApp()
  const stage = useStage()
  const edit = can('OTM', 'edit')
  const [date, setDate] = useState(today())
  const [d, setD] = useState<OtDashboard | null>(null)
  const [theatres, setTheatres] = useState<OtTheatre[]>([])
  const [cases, setCases] = useState<OtCase[]>([])
  const load = () => { api.ot.dashboard().then(setD); api.ot.theatres().then(setTheatres); api.ot.cases({ date }).then(setCases) }
  useEffect(() => { load() }, [date])
  const setStatus = async (th: OtTheatre, s: string) => { try { setTheatres(await api.ot.theatreStatus(th.id, s)) } catch (e) { toast((e as Error).message, true) } }
  const isToday = date === today()
  return (
    <div className="stack">
      {d && isToday && <div className="grid g4">
        <Stat icon={<Scissors size={20} />} label={t('ot.stat.today', 'Surgeries today')} value={String(d.today)} sub={`${d.done} done · ${d.waiting} waiting`} />
        <Stat icon={<HeartPulse size={20} />} label={t('ot.stat.inTheatre', 'In theatre now')} value={String(d.inProgress)} sub={d.emergencies ? `${d.emergencies} emergency today` : 'no emergencies today'} tone="#b91c1c" />
        <Stat icon={<Clock size={20} />} label={t('ot.stat.delay', 'Average start delay')} value={d.avgStartDelayMin === null ? '—' : `${d.avgStartDelayMin} min`} sub={`last 30 days · ${d.cancelled30d} cancelled/postponed`} tone="#b45309" />
        <Stat icon={<Receipt size={20} />} label={t('ot.stat.unbilled', 'Waiting to be billed')} value={String(d.unbilled)} sub="finished cases" tone="#1d4ed8" />
      </div>}
      <div className="row">
        <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        {!isToday && <button className="btn secondary sm" onClick={() => setDate(today())}>Today</button>}
        <span className="spacer" />
        <button className="btn secondary" onClick={() => printOt.list(cfg, cases.filter(c => !['CANCELLED', 'POSTPONED'].includes(c.status)), date)}><Printer size={16} /> {t('ot.printList', 'Print OT list')}</button>
        {edit && <button className="btn" onClick={() => onSchedule(date)}><Plus size={16} /> {t('ot.schedule', 'Schedule surgery')}</button>}
      </div>
      <div className="ot-lane">
        {theatres.filter(x => x.active).map(th => {
          const list = cases.filter(c => c.theatreId === th.id)
          const use = d?.theatres.find(x => x.theatre === th.name)
          return (
            <div key={th.id} className="card">
              <div className="card-head" style={{ borderTop: `4px solid ${THEATRE_TONE[th.status]}` }}>
                <div><h3>{th.name}</h3><div className="small muted">{lower(th.theatreType)} · {th.dayStart}–{th.dayEnd}{isToday && use ? ` · ${use.utilisation}% used today` : ''}</div></div>
                <span className="small" style={{ color: THEATRE_TONE[th.status], fontWeight: 700 }}>{lower(th.status)}</span>
              </div>
              <div className="card-pad stack" style={{ gap: 8 }}>
                {edit && th.status === 'CLEANING' && <button className="btn secondary sm" onClick={() => setStatus(th, 'FREE')}><CheckCircle2 size={14} /> {t('ot.markReady', 'Mark ready')}</button>}
                {edit && th.status === 'FREE' && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setStatus(th, 'BLOCKED')}>Block theatre</button>}
                {edit && th.status === 'BLOCKED' && <button className="btn secondary sm" onClick={() => setStatus(th, 'FREE')}>Unblock</button>}
                {list.map(c => (
                  <div key={c.id} className={'card ot-card ' + c.priority} style={{ opacity: ['CANCELLED', 'POSTPONED'].includes(c.status) ? .5 : 1 }} onClick={() => nav('/app/ot/' + c.id)}>
                    <div className="row"><b className="mono">{fmtTime(c.scheduledAt)}</b>{c.priority === 'EMERGENCY' && <span className="badge bad"><Siren size={11} /> {t('ot.emergency', 'Emergency')}</span>}
                      <span className="spacer" /><span className="badge">{stage(c.status)}</span></div>
                    <div className="bold" style={{ marginTop: 6 }}>{c.procedureName}</div>
                    <div className="small">{c.patientName} <span className="muted">· {age(c.dob)} {c.gender}</span></div>
                    <div className="small muted">{c.surgeonName}{c.anaesthesia ? ` · ${c.anaesthesia}` : ''} · {c.durationMin} min</div>
                    {c.allergies && <div className="small" style={{ color: 'var(--bad)', marginTop: 4 }}><AlertTriangle size={11} /> {c.allergies}</div>}
                  </div>
                ))}
                {!list.length && <div className="small muted">{t('ot.noCases', 'No cases on this day.')}</div>}
                {edit && th.status !== 'BLOCKED' && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => onSchedule(date)}><Plus size={13} /> {t('ot.addCase', 'Add case')}</button>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ schedule list

function Schedule() {
  const nav = useNavigate()
  const { t } = useApp()
  const stage = useStage()
  const [from, setFrom] = useState(today())
  const [to, setTo] = useState(new Date(Date.now() + 6 * 86400000).toLocaleDateString('en-CA'))
  const [rows, setRows] = useState<OtCase[]>([])
  useEffect(() => { api.ot.cases({ from, to }).then(setRows) }, [from, to])
  return (
    <DataTable rows={rows} rowKey={c => c.id} storageKey="ot-schedule" exportName={`ot_schedule_${from}_${to}`} onRowClick={c => nav('/app/ot/' + c.id)}
      emptyText="No surgeries in this period."
      toolbar={<div className="row" style={{ gap: 6 }}><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
      columns={[
        { key: 'scheduledAt', label: 'When', type: 'date', render: c => <><b>{fmtDate(c.scheduledAt)}</b> <span className="mono">{fmtTime(c.scheduledAt)}</span></> },
        { key: 'caseNo', label: 'Case', render: c => <span className="mono">{c.caseNo}</span> },
        { key: 'patientName', label: 'Patient', render: c => <><b>{c.patientName}</b><div className="small muted">{c.uhid}{c.admNo ? ` · ${c.admNo}` : ` · ${t('ot.dayCare', 'Day-care')}`}</div></> },
        { key: 'procedureName', label: t('ot.procedure', 'Procedure') },
        { key: 'theatreName', label: t('ot.theatre', 'Theatre'), type: 'enum' },
        { key: 'surgeonName', label: t('ot.surgeon', 'Surgeon'), type: 'enum' },
        { key: 'anaesthetistName', label: t('ot.anaesthetist', 'Anaesthetist'), type: 'enum', hidden: true },
        { key: 'anaesthesia', label: t('ot.anaesthesia', 'Anaesthesia'), type: 'enum', hidden: true },
        { key: 'priority', label: t('ot.priority', 'Priority'), type: 'enum', render: c => c.priority === 'EMERGENCY' ? <span className="badge bad">{t('ot.emergency', 'Emergency')}</span> : <span className="muted small">{t('ot.elective', 'Elective')}</span> },
        { key: 'status', label: 'Status', type: 'enum', value: c => stage(c.status), render: c => <span className="badge">{stage(c.status)}</span> },
        { key: 'billed', label: 'Billed', type: 'enum', value: c => c.billed ? 'Yes' : 'No', hidden: true },
      ]} />
  )
}

// ------------------------------------------------------------------ catalogue & theatres

type Extra = { name: string; amount: number }
const parseExtras = (s?: string | null): Extra[] => { try { return s ? JSON.parse(s) : [] } catch { return [] } }
const packageTotal = (p: OtProcedure) => {
  const base = p.otCharge + p.surgeonFee + (p.assistantFee ?? 0) + p.anaesthetistFee + parseExtras(p.extras).reduce((s, x) => s + Number(x.amount || 0), 0)
  return base * (1 + (p.taxPct ?? 0) / 100)
}

function Procedures() {
  const { toast, can, t } = useApp()
  const [settings] = useOtSettings()
  const [rows, setRows] = useState<OtProcedure[]>([])
  const [e, setE] = useState<OtProcedure | null>(null)
  const [extras, setExtras] = useState<Extra[]>([])
  useEffect(() => { api.ot.procedures().then(setRows) }, [])
  const open = (p: OtProcedure) => { setE(p); setExtras(parseExtras(p.extras)) }
  const save = async () => {
    if (!e) return
    try { setRows(await api.ot.saveProcedure({ ...e, extras: JSON.stringify(extras.filter(x => x.name.trim())) })); setE(null); toast('Procedure saved') }
    catch (x) { toast((x as Error).message, true) }
  }
  const num = (k: keyof OtProcedure) => (ev: React.ChangeEvent<HTMLInputElement>) => e && setE({ ...e, [k]: Number(ev.target.value) })
  const blank: OtProcedure = { code: '', name: '', specialty: 'General Surgery', durationMin: 60, anaesthesia: settings.anaesthesiaTypes[0] ?? 'GA', otCharge: 0, surgeonFee: 0, anaesthetistFee: 0, assistantFee: 0, taxPct: 0, extras: null, active: true }
  return (
    <>
      <DataTable rows={rows} rowKey={p => p.id ?? p.code} storageKey="ot-procedures" exportName="ot_procedures" onRowClick={p => can('OTM', 'edit') && open(p)}
        toolbar={can('OTM', 'edit') && <><button className="btn sm" onClick={() => open(blank)}><Plus size={14} /> New procedure</button>
          <Link className="btn secondary sm" to="/app/data">Import from Excel</Link></>}
        columns={[
          { key: 'code', label: 'Code', render: p => <span className="mono">{p.code}</span> },
          { key: 'name', label: t('ot.procedure', 'Procedure'), render: p => <b>{p.name}</b> },
          { key: 'specialty', label: 'Specialty', type: 'enum' },
          { key: 'durationMin', label: 'Minutes', type: 'number' },
          { key: 'anaesthesia', label: t('ot.anaesthesia', 'Anaesthesia'), type: 'enum' },
          { key: 'otCharge', label: 'OT charge', type: 'number', render: p => money(p.otCharge) },
          { key: 'surgeonFee', label: 'Surgeon fee', type: 'number', render: p => money(p.surgeonFee) },
          { key: 'assistantFee', label: 'Assistant fee', type: 'number', render: p => money(p.assistantFee), hidden: true },
          { key: 'anaesthetistFee', label: 'Anaesthetist fee', type: 'number', render: p => money(p.anaesthetistFee) },
          { key: 'extras', label: 'Extra charges', value: p => parseExtras(p.extras).map(x => x.name).join(', '), render: p => <span className="small muted">{parseExtras(p.extras).map(x => `${x.name} ${money(x.amount)}`).join(' · ') || '—'}</span> },
          { key: 'taxPct', label: 'Tax %', type: 'number', hidden: true },
          { key: 'package', label: 'Package total', type: 'number', value: p => packageTotal(p), render: p => <b>{money(packageTotal(p))}</b> },
          { key: 'active', label: 'Active', type: 'enum', value: p => p.active ? 'Yes' : 'No', hidden: true },
        ]} />
      {e && (
        <Modal title={e.id ? 'Edit procedure' : 'New procedure'} wide onClose={() => setE(null)} footer={<><span className="muted" style={{ marginRight: 'auto' }}>Package total {money(packageTotal({ ...e, extras: JSON.stringify(extras) }))}{e.taxPct ? ' incl. tax' : ''}</span>
          <button className="btn secondary" onClick={() => setE(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field">Code<input value={e.code} onChange={x => setE({ ...e, code: x.target.value.toUpperCase() })} /></label>
            <label className="field">Specialty<input value={e.specialty} onChange={x => setE({ ...e, specialty: x.target.value })} /></label>
            <label className="field full">Procedure name<input value={e.name} onChange={x => setE({ ...e, name: x.target.value })} /></label>
            <label className="field">Usual duration (minutes)<input type="number" value={e.durationMin} onChange={num('durationMin')} /></label>
            <label className="field">Default anaesthesia<select value={e.anaesthesia} onChange={x => setE({ ...e, anaesthesia: x.target.value })}>
              {[...new Set([...settings.anaesthesiaTypes, e.anaesthesia])].map(a => <option key={a}>{a}</option>)}</select></label>
            <label className="field">OT charge (₹)<input type="number" value={e.otCharge} onChange={num('otCharge')} /></label>
            <label className="field">Surgeon fee (₹)<input type="number" value={e.surgeonFee} onChange={num('surgeonFee')} /></label>
            <label className="field">Assistant surgeon fee (₹) <span className="small muted">charged when an assistant is set</span><input type="number" value={e.assistantFee} onChange={num('assistantFee')} /></label>
            <label className="field">Anaesthetist fee (₹) <span className="small muted">charged when an anaesthetist is set</span><input type="number" value={e.anaesthetistFee} onChange={num('anaesthetistFee')} /></label>
            <label className="field">Tax % <span className="small muted">on these charges (not on consumables)</span><input type="number" min={0} max={28} step={0.5} value={e.taxPct} onChange={num('taxPct')} /></label>
            <label className="field row" style={{ alignSelf: 'end' }}><input type="checkbox" checked={e.active} onChange={x => setE({ ...e, active: x.target.checked })} /> Active</label>
            <div className="field full">Extra charge lines <span className="small muted">(e.g. OT gases, equipment, C-arm, instrument charges)</span>
              <div className="stack" style={{ gap: 6, marginTop: 6 }}>
                {extras.map((x, i) => (
                  <div key={i} className="row" style={{ gap: 6 }}>
                    <input style={{ flex: 1 }} placeholder="Charge name" value={x.name} onChange={ev => setExtras(extras.map((y, j) => j === i ? { ...y, name: ev.target.value } : y))} />
                    <input type="number" style={{ width: 120 }} placeholder="₹" value={x.amount} onChange={ev => setExtras(extras.map((y, j) => j === i ? { ...y, amount: Number(ev.target.value) } : y))} />
                    <button className="icon-btn" onClick={() => setExtras(extras.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                  </div>
                ))}
                <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setExtras([...extras, { name: '', amount: 0 }])}><Plus size={13} /> Add charge line</button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function Theatres() {
  const { toast, can } = useApp()
  const [settings] = useOtSettings()
  const [rows, setRows] = useState<OtTheatre[]>([])
  const [e, setE] = useState<Partial<OtTheatre> | null>(null)
  useEffect(() => { api.ot.theatres().then(setRows) }, [])
  const save = async () => { if (!e) return; try { setRows(await api.ot.saveTheatre(e)); setE(null); toast('Theatre saved') } catch (x) { toast((x as Error).message, true) } }
  return (
    <div className="card">
      <div className="card-head"><h3>Theatres</h3>{can('OTM', 'edit') && <button className="btn sm" onClick={() => setE({ code: '', name: '', theatreType: settings.theatreTypes[0], active: true, dayStart: '08:00', dayEnd: '18:00' })}><Plus size={14} /> Add theatre</button>}</div>
      <table className="tbl"><thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Working hours</th><th>Status</th><th>Now</th><th /></tr></thead>
        <tbody>{rows.map(th => (
          <tr key={th.id}><td className="mono">{th.code}</td><td><b>{th.name}</b>{!th.active && <span className="badge" style={{ marginLeft: 6 }}>inactive</span>}</td><td>{lower(th.theatreType)}</td>
            <td className="mono small">{th.dayStart}–{th.dayEnd}</td>
            <td><span style={{ color: THEATRE_TONE[th.status], fontWeight: 600 }}>{lower(th.status)}</span></td>
            <td className="small">{th.currentCase ? `${th.currentCase} · ${th.currentPatient}` : <span className="muted">—</span>}</td>
            <td className="right">{can('OTM', 'edit') && <button className="btn ghost sm" onClick={() => setE(th)}><Pencil size={13} /> Edit</button>}</td></tr>
        ))}</tbody></table>
      {e && (
        <Modal title={e.id ? 'Edit theatre' : 'Add theatre'} onClose={() => setE(null)} footer={<><button className="btn secondary" onClick={() => setE(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field">Code<input value={e.code ?? ''} onChange={x => setE({ ...e, code: x.target.value.toUpperCase() })} /></label>
            <label className="field">Name<input value={e.name ?? ''} onChange={x => setE({ ...e, name: x.target.value })} /></label>
            <label className="field">Type<select value={e.theatreType} onChange={x => setE({ ...e, theatreType: x.target.value })}>
              {[...new Set([...settings.theatreTypes, ...(e.theatreType ? [e.theatreType] : [])])].map(x => <option key={x} value={x}>{lower(x)}</option>)}</select></label>
            <label className="field row" style={{ alignSelf: 'end' }}><input type="checkbox" checked={e.active !== false} onChange={x => setE({ ...e, active: x.target.checked })} /> In use</label>
            <label className="field">Opens at<input type="time" value={e.dayStart ?? '08:00'} onChange={x => setE({ ...e, dayStart: x.target.value })} /></label>
            <label className="field">Closes at<input type="time" value={e.dayEnd ?? '18:00'} onChange={x => setE({ ...e, dayEnd: x.target.value })} /></label>
            <div className="full small muted">Working hours are used to work out how much of the day the theatre was in use.</div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function Ot() {
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const { t, isAdmin, can } = useApp()
  const tab = params.get('tab') ?? 'board'
  const [schedule, setSchedule] = useState<{ date: string; patient?: Patient | null; admissionId?: number } | null>(null)
  const [key, setKey] = useState(0)
  useEffect(() => {
    // Deep link from a patient or admission: /app/ot?new=1&patient=12&admission=3
    const pid = params.get('patient')
    if (params.get('new')) {
      if (pid) api.patient(Number(pid)).then(p => setSchedule({ date: today(), patient: p, admissionId: params.get('admission') ? Number(params.get('admission')) : undefined }))
      else setSchedule({ date: today() })
    }
  }, [])
  const tabs: [string, string][] = [['board', t('ot.tab.board', 'OT board')], ['schedule', t('ot.tab.schedule', 'Schedule')], ['procedures', t('ot.tab.procedures', 'Procedures & rates')], ['theatres', t('ot.tab.theatres', 'Theatres')]]
  if (isAdmin || can('SET', 'edit')) tabs.push(['setup', t('ot.tab.setup', 'OT set-up')])
  return (
    <>
      <PageHead title={t('ot.title', 'Operation theatre')} sub={t('ot.sub', 'Surgery list, safety checklist, OT notes and billing')} />
      <div className="tabs">{tabs.map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{l}</button>)}</div>
      {tab === 'board' && <Board key={key} onSchedule={date => setSchedule({ date })} />}
      {tab === 'schedule' && <Schedule key={key} />}
      {tab === 'procedures' && <Procedures />}
      {tab === 'theatres' && <Theatres />}
      {tab === 'setup' && <OtSetup />}
      {schedule && <ScheduleSurgery preset={schedule} onClose={() => { setSchedule(null); if (params.get('new')) setParams({}) }}
        onDone={d => { setSchedule(null); setKey(k => k + 1); nav('/app/ot/' + d.case.id) }} />}
    </>
  )
}

// ------------------------------------------------------------------ case page

export function OtCasePage() {
  const id = Number(useParams().id)
  const nav = useNavigate()
  const { toast, can, cfg, t } = useApp()
  const stage = useStage()
  const [settings] = useOtSettings()
  const edit = can('OTM', 'edit')
  const [d, setD] = useState<OtDetail | null>(null)
  const [notes, setNotes] = useState<OtNotes | null>(null)
  const [items, setItems] = useState<{ id: number; name: string; category: string; qty: number; mrp: number }[]>([])
  const [pick, setPick] = useState({ itemId: '', qty: 1, name: '', rate: 0 })
  const [resched, setResched] = useState(false)
  const apply = (x: OtDetail) => {
    setD(x)
    let custom: Record<string, unknown> = {}
    try { custom = x.case.customFields ? JSON.parse(x.case.customFields) : {} } catch { /* ignore */ }
    setNotes({ postOpDiagnosis: x.case.postOpDiagnosis, findings: x.case.findings, procedureNotes: x.case.procedureNotes, implants: x.case.implants,
      bloodLossMl: x.case.bloodLossMl, complications: x.case.complications, postOpOrders: x.case.postOpOrders, team: x.case.team, anaesthesia: x.case.anaesthesia, custom })
  }
  const load = () => api.ot.case(id).then(apply)
  useEffect(() => { load(); api.ot.items().then(setItems).catch(() => {}) }, [id])
  if (!d || !notes) return null
  const c = d.case
  const step = OT_FLOW.indexOf(c.status)
  const inactive = ['CANCELLED', 'POSTPONED'].includes(c.status)
  const run = async (fn: () => Promise<OtDetail>, msg?: string) => { try { apply(await fn()); if (msg) toast(msg) } catch (e) { toast((e as Error).message, true) } }
  const next = NEXT[c.status]
  const reasonThen = (status: string) => { const r = prompt(`Reason to mark this case ${status.toLowerCase()}:`); if (r) run(() => api.ot.status(id, status, r), stage(status)) }
  const ticked = (k: string, phase: string) => !!d.checklist[k] || !!d.checklist[phase]
  const subTotal = d.charges.reduce((s, x) => s + Number(x.amount), 0)
  const taxTotal = d.charges.reduce((s, x) => s + Number(x.tax ?? 0), 0)
  const notesLocked = !edit || inactive
  const getNote = (k: string, builtin: boolean) => builtin ? (notes as Record<string, unknown>)[k] : notes.custom?.[k]
  const setNote = (k: string, builtin: boolean, v: unknown) => builtin ? setNotes({ ...notes, [k]: v }) : setNotes({ ...notes, custom: { ...notes.custom, [k]: v } })

  return (
    <>
      <PageHead title={`${c.caseNo} · ${c.procedureName}`} sub={<Link to="/app/ot">← {t('ot.tab.board', 'OT board')}</Link>}>
        <button className="btn secondary" onClick={() => printOt.consent(cfg, c, settings, 'en')}><FileText size={16} /> {t('ot.consent', 'Consent form')}</button>
        {settings.consentHi && <button className="btn secondary" onClick={() => printOt.consent(cfg, c, settings, 'hi')}><FileText size={16} /> सहमति पत्र (हिन्दी)</button>}
        <button className="btn secondary" onClick={() => printOt.notes(cfg, d, settings)}><Printer size={16} /> {t('ot.notesPrint', 'OT notes')}</button>
        {edit && ['SCHEDULED', 'PRE_OP', 'POSTPONED'].includes(c.status) && <button className="btn secondary" onClick={() => setResched(true)}><CalendarClock size={16} /> {t('ot.reschedule', 'Reschedule')}</button>}
        {edit && next && !inactive && <button className="btn" onClick={() => run(() => api.ot.status(id, next), stage(next))}>{t('ot.next.' + next, next)}</button>}
      </PageHead>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260 }}>
            <div className="row" style={{ gap: 8 }}><h2 style={{ fontSize: 20 }}><Link to={'/app/patients/' + c.patientId}>{c.patientName}</Link></h2>
              {c.priority === 'EMERGENCY' && <span className="badge bad"><Siren size={12} /> {t('ot.emergency', 'Emergency')}</span>}{inactive && <span className="badge warn">{stage(c.status)}</span>}</div>
            <div className="muted small" style={{ marginTop: 4 }}>{c.uhid} · {age(c.dob)} {c.gender}{c.bloodGroup ? ` · ${c.bloodGroup}` : ''} · {c.admNo ? <Link to={'/app/ipd/' + c.admissionId}>{c.admNo}</Link> : t('ot.dayCare', 'Day-care')}</div>
            <div className="row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
              {c.allergies ? <span className="badge bad"><AlertTriangle size={12} /> {t('ot.allergy', 'Allergy')}: {c.allergies}</span> : <span className="badge ok">{t('ot.noAllergy', 'No known allergies')}</span>}
              <span className="badge">{c.theatreName}</span><span className="badge">{fmtDate(c.scheduledAt)} {fmtTime(c.scheduledAt)} · {c.durationMin} min</span>
              {c.anaesthesia && <span className="badge">{c.anaesthesia}</span>}
            </div>
          </div>
          <div className="small" style={{ minWidth: 240 }}>
            <div><span className="muted">{t('ot.surgeon', 'Surgeon')}:</span> <b>{c.surgeonName}</b></div>
            {c.assistantName && <div><span className="muted">{t('ot.assistant', 'Assistant surgeon')}:</span> {c.assistantName}</div>}
            <div><span className="muted">{t('ot.anaesthetist', 'Anaesthetist')}:</span> {c.anaesthetistName ?? '—'}</div>
            {c.team && <div><span className="muted">{t('ot.team', 'OT team')}:</span> {c.team}</div>}
            {c.preOpDiagnosis && <div><span className="muted">{t('ot.preOpDiagnosis', 'Pre-operative diagnosis')}:</span> {c.preOpDiagnosis}</div>}
          </div>
        </div>
        {inactive ? <div className="alert warn small" style={{ marginTop: 12 }}><XCircle size={14} /> {stage(c.status)}: {c.cancelReason}</div> : (
          <div className="ot-steps" style={{ marginTop: 14 }}>
            {OT_FLOW.map((k, i) => {
              const at = ({ IN_OT: c.wheelInAt, STARTED: c.startAt, ENDED: c.endAt, RECOVERY: c.wheelOutAt, DONE: c.doneAt } as Record<string, string | undefined>)[k]
              return <div key={k} className={'ot-step' + (i < step ? ' done' : i === step ? ' now' : '')}><b>{stage(k)}</b>{at ? fmtTime(at) : i < step ? '✓' : ''}</div>
            })}
          </div>
        )}
        {edit && ['SCHEDULED', 'PRE_OP'].includes(c.status) && (
          <div className="row" style={{ marginTop: 10, gap: 6 }}>
            <button className="btn ghost sm" onClick={() => reasonThen('POSTPONED')}>{t('ot.postpone', 'Postpone')}</button>
            <button className="btn ghost sm" style={{ color: 'var(--bad)' }} onClick={() => reasonThen('CANCELLED')}>{t('ot.cancel', 'Cancel case')}</button>
          </div>
        )}
      </div>

      <div className="split">
        <div className="stack">
          <div className="card">
            <div className="card-head"><h3><ShieldCheck size={16} style={{ verticalAlign: -3 }} /> {t('ot.checklist', 'Safety checklist')}</h3>
              <span className="small muted">{t('ot.checklistHint', 'Items marked * must be ticked to move the case on')}</span></div>
            <div className="card-pad grid g2">
              {settings.checklist.map(g => {
                const complete = g.items.filter(i => i.required).every(i => ticked(i.key, g.phase))
                return (
                  <div key={g.phase} className={'check-group' + (complete ? ' complete' : '')}>
                    <div className="row"><b>{g.title}</b>{complete && <CheckCircle2 size={16} color="var(--ok)" />}<span className="spacer" /><span className="small muted">{g.when}</span></div>
                    {g.items.map(i => (
                      <label key={i.key} className="check-item small"><input type="checkbox" disabled={!edit || inactive} checked={ticked(i.key, g.phase)}
                        onChange={e => {
                          // Show the tick at once; the server's answer replaces it (or puts it back on error).
                          const v = e.target.checked
                          setD({ ...d, checklist: { ...d.checklist, [i.key]: v } })
                          api.ot.checklist(id, { [i.key]: v }).then(apply).catch(err => { toast((err as Error).message, true); load() })
                        }} />{i.label}{i.required && <span style={{ color: 'var(--bad)' }}> *</span>}</label>
                    ))}
                    {!g.items.length && <div className="small muted">No items — set them up in OT set-up.</div>}
                  </div>
                )
              })}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>{t('ot.notes', 'Operation notes')}</h3>
              {!notesLocked && <button className="btn sm" onClick={() => run(() => api.ot.notes(id, notes), 'Notes saved')}>{t('ot.saveNotes', 'Save notes')}</button>}</div>
            <div className="card-pad form-grid">
              {settings.noteFields.filter(f => f.visible).map(f => {
                const v = getNote(f.key, f.builtin)
                const full = f.type === 'textarea' || ['postOpDiagnosis', 'complications'].includes(f.key)
                return (
                  <label key={f.key} className={'field' + (full ? ' full' : '')}>{f.label}
                    {f.type === 'textarea' ? <textarea rows={3} disabled={notesLocked} value={String(v ?? '')} onChange={e => setNote(f.key, f.builtin, e.target.value)} />
                      : f.type === 'number' ? <input type="number" disabled={notesLocked} value={v === undefined || v === null ? '' : String(v)}
                        onChange={e => setNote(f.key, f.builtin, e.target.value === '' ? undefined : Number(e.target.value))} />
                      : f.type === 'yesno' ? <select disabled={notesLocked} value={v === undefined || v === null ? '' : String(v)} onChange={e => setNote(f.key, f.builtin, e.target.value === '' ? undefined : e.target.value === 'true')}>
                        <option value="">—</option><option value="true">Yes</option><option value="false">No</option></select>
                      : <input disabled={notesLocked} value={String(v ?? '')} onChange={e => setNote(f.key, f.builtin, e.target.value)} />}
                  </label>
                )
              })}
              <label className="field full">{t('ot.team', 'OT team')}<input disabled={notesLocked} value={notes.team ?? ''} onChange={e => setNotes({ ...notes, team: e.target.value })} /></label>
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>{t('ot.consumables', 'Consumables & implants')}</h3><span className="small muted">{t('ot.fromStock', 'deducted from stock')}</span></div>
            <div className="card-pad stack" style={{ gap: 8 }}>
              {d.consumables.map(x => (
                <div key={x.id} className="row small"><span style={{ flex: 1 }}>{x.name} × {x.qty}</span><span className="mono">{money(x.amount)}</span>
                  {edit && !c.billed && <button className="icon-btn" title="Remove (returns to stock)" onClick={() => run(() => api.ot.removeConsumable(id, x.id))}><Trash2 size={14} /></button>}</div>
              ))}
              {!d.consumables.length && <div className="small muted">Nothing recorded yet.</div>}
              {edit && !c.billed && !inactive && (
                <div className="stack" style={{ gap: 6, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  <select value={pick.itemId} onChange={e => setPick({ ...pick, itemId: e.target.value })}>
                    <option value="">From stock…</option>{items.map(i => <option key={i.id} value={i.id}>{i.name} · {i.qty} left · {money(i.mrp)}</option>)}
                    <option value="other">Other (not stocked)</option></select>
                  {pick.itemId === 'other' && <div className="row" style={{ gap: 6 }}><input style={{ flex: 1 }} placeholder="Name" value={pick.name} onChange={e => setPick({ ...pick, name: e.target.value })} />
                    <input type="number" style={{ width: 100 }} placeholder="Rate ₹" value={pick.rate || ''} onChange={e => setPick({ ...pick, rate: Number(e.target.value) })} /></div>}
                  <div className="row" style={{ gap: 6 }}><input type="number" min={1} style={{ width: 80 }} value={pick.qty} onChange={e => setPick({ ...pick, qty: Number(e.target.value) })} />
                    <button className="btn sm" disabled={!pick.itemId} onClick={() => run(() => api.ot.addConsumable(id, pick.itemId === 'other'
                      ? { name: pick.name, rate: pick.rate, qty: pick.qty } : { itemId: Number(pick.itemId), qty: pick.qty }), 'Added').then(() => { setPick({ itemId: '', qty: 1, name: '', rate: 0 }); api.ot.items().then(setItems) })}>
                      <Plus size={13} /> Add</button></div>
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3><Receipt size={16} style={{ verticalAlign: -3 }} /> {t('ot.billing', 'Billing')}</h3>{c.billed && <span className="badge ok">Billed</span>}</div>
            <div className="card-pad stack" style={{ gap: 6 }}>
              {d.charges.map((x, i) => <div key={i} className="row small"><span style={{ flex: 1 }}>{x.description}{x.qty > 1 ? ` × ${x.qty}` : ''}</span><span className="mono">{money(x.amount)}</span></div>)}
              {!d.charges.length && <div className="small muted">No rates set for this procedure — set them in Procedures &amp; rates.</div>}
              {taxTotal > 0 && <div className="row small"><span style={{ flex: 1 }} className="muted">{t('ot.tax', 'Tax')}</span><span className="mono">{money(taxTotal)}</span></div>}
              <div className="row" style={{ borderTop: '1px solid var(--border)', paddingTop: 6 }}><b style={{ flex: 1 }}>{t('ot.total', 'Total')}</b><b className="mono">{money(subTotal + taxTotal)}</b></div>
              {c.billed ? (c.invoiceId ? <button className="btn secondary sm" onClick={() => nav('/app/billing?invoice=' + c.invoiceId)}>Open invoice</button>
                : <div className="small muted">Added to the IPD bill of {c.admNo}; it is settled at discharge.</div>)
                : edit && <button className="btn sm" disabled={step < OT_FLOW.indexOf('ENDED') || !d.charges.length}
                  onClick={() => run(() => api.ot.bill(id), c.admNo ? 'Charges added to the IPD bill' : 'Day-care invoice raised')}>
                  {c.admNo ? `${t('ot.addToIpd', 'Add to IPD bill')} (${c.admNo})` : t('ot.raiseInvoice', 'Raise day-care invoice')}</button>}
              {!c.billed && step < OT_FLOW.indexOf('ENDED') && <div className="small muted">{t('ot.billAfterEnd', 'Billing opens when the surgery has ended.')}</div>}
            </div>
          </div>
        </div>
      </div>
      {resched && <ScheduleSurgery existing={c} onClose={() => setResched(false)} onDone={x => { setResched(false); apply(x) }} />}
    </>
  )
}
