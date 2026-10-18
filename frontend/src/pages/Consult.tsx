import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, FlaskConical, Lock, Mic, Plus, Printer, Receipt, Save, Sparkles, Trash2 } from 'lucide-react'
import { api, Encounter, Patient, RxItem } from '../api'
import { useApp } from '../app/context'
import { age, fmtDate, PageHead, Status } from '../app/ui'
import { print } from '../app/printDocs'

const VITALS: [string, string][] = [['bp', 'BP mmHg'], ['pulse', 'Pulse /min'], ['temp', 'Temp °F'], ['spo2', 'SpO₂ %'], ['weight', 'Weight kg'], ['height', 'Height cm']]
const TEMPLATES: Record<string, Partial<Encounter> & { rx: RxItem[] }> = {
  'Viral fever': {
    diagnosis: 'Acute viral fever', advice: 'Plenty of fluids, rest. Return if fever > 3 days or breathing difficulty.',
    rx: [{ drug: 'Paracetamol 650 mg', dose: '1 tab', frequency: '1-1-1', duration: '3 days', instructions: 'After food, if fever' }],
  },
  Hypertension: {
    diagnosis: 'Essential hypertension', advice: 'Low-salt diet, 30 min walk daily, home BP log.',
    rx: [{ drug: 'Amlodipine 5 mg', dose: '1 tab', frequency: '1-0-0', duration: '30 days', instructions: 'Morning' }],
  },
  Gastritis: {
    diagnosis: 'Acute gastritis', advice: 'Avoid spicy food, small frequent meals.',
    rx: [{ drug: 'Pantoprazole 40 mg', dose: '1 tab', frequency: '1-0-0', duration: '14 days', instructions: 'Before breakfast' }],
  },
}
const FREQ = ['1-0-0', '0-0-1', '1-0-1', '1-1-1', 'SOS', 'Weekly']

export default function Consult() {
  const id = Number(useParams().id)
  const nav = useNavigate()
  const { toast, cfg } = useApp()
  const [e, setE] = useState<Encounter | null>(null)
  const [p, setP] = useState<Patient | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [ai, setAi] = useState<string[] | null>(null)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    api.encounter(id).then(x => { setE(x); api.patient(x.patientId).then(setP) })
  }, [id])
  useEffect(() => {
    if (!e) return
    const drugs = e.prescription.map(r => r.drug).filter(Boolean)
    const t = setTimeout(() => api.rxCheck(e.patientId, drugs).then(setWarnings).catch(() => {}), 300)
    return () => clearTimeout(t)
  }, [e?.prescription])
  if (!e || !p) return null
  const locked = e.status === 'SIGNED'

  const upd = (patch: Partial<Encounter>) => { setE({ ...e, ...patch }); setDirty(true) }
  const setRx = (i: number, patch: Partial<RxItem>) => upd({ prescription: e.prescription.map((r, j) => j === i ? { ...r, ...patch } : r) })
  const save = async (quiet = false) => {
    const s = await api.saveEncounter(e.id, e); setE(s); setDirty(false); if (!quiet) toast('Draft saved'); return s
  }
  const sign = async () => {
    if (!e.diagnosis?.trim()) return toast('Add a diagnosis before signing', true)
    await save(true); setE(await api.signEncounter(e.id)); toast('Consultation signed and locked')
  }
  const applyTemplate = (k: string) => {
    const t = TEMPLATES[k]; if (!t) return
    upd({ diagnosis: t.diagnosis, advice: t.advice, prescription: [...e.prescription.filter(r => r.drug), ...t.rx] })
  }
  const dictate = () => {
    const SR = (window as unknown as { webkitSpeechRecognition?: new () => { lang: string; onresult: (ev: { results: { 0: { transcript: string } }[] }) => void; start: () => void } }).webkitSpeechRecognition
    if (!SR) return toast('Voice dictation needs Chrome or Edge', true)
    const r = new SR(); r.lang = 'en-IN'
    r.onresult = ev => upd({ notes: ((e.notes ?? '') + ' ' + ev.results[0][0].transcript).trim() })
    r.start(); toast('Listening… speak your notes')
  }

  return (
    <>
      <div className="no-print">
        <PageHead title="Consultation" sub={<Link to="/app/opd">← Worklist</Link>}>
          <Status s={e.status} />
          <button className="btn secondary" onClick={() => print.prescription(cfg, p, e)}><Printer size={16} /> Print Rx</button>
          {!locked && <button className="btn secondary" onClick={() => save()} disabled={!dirty}><Save size={16} /> Save draft</button>}
          {!locked ? <button className="btn" onClick={sign}><CheckCircle2 size={16} /> Sign &amp; complete</button>
            : <button className="btn" onClick={() => nav('/app/billing?patient=' + p.id)}><Receipt size={16} /> Create bill</button>}
        </PageHead>
      </div>

      <div className="split">
        <div className="stack">
          <div className="card card-pad">
            <div className="row">
              <div><h2 style={{ fontSize: 20 }}>{p.fullName}</h2><div className="muted">{p.uhid} · {age(p.dob)} {p.gender} · {p.bloodGroup ?? 'Blood group unknown'} · {fmtDate(e.visitAt)} · {e.doctorName}</div></div>
              <div className="spacer" />
              {p.allergies && <span className="badge bad"><AlertTriangle size={12} /> Allergy: {p.allergies}</span>}
            </div>
          </div>
          {locked && <div className="alert info no-print"><Lock size={16} /> This note is signed and locked. Amendments will be added as addenda in a later release.</div>}

          <div className="card">
            <div className="card-head"><h3>Vitals</h3></div>
            <div className="card-pad vitals">
              {VITALS.map(([k, l]) => (
                <div className="vital" key={k}><span>{l}</span><input disabled={locked} value={e.vitals[k] ?? ''} onChange={ev => upd({ vitals: { ...e.vitals, [k]: ev.target.value } })} /></div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Clinical notes</h3>
              {!locked && <div className="row">
                <select onChange={ev => { applyTemplate(ev.target.value); ev.target.value = '' }} defaultValue=""><option value="" disabled>Apply template…</option>{Object.keys(TEMPLATES).map(k => <option key={k}>{k}</option>)}</select>
                <button className="btn secondary sm" onClick={dictate}><Mic size={14} /> Dictate</button>
              </div>}
            </div>
            <div className="card-pad form-grid">
              <label className="field full">Chief complaints<textarea rows={2} disabled={locked} value={e.complaints ?? ''} onChange={ev => upd({ complaints: ev.target.value })} /></label>
              <label className="field full">Examination &amp; notes<textarea rows={3} disabled={locked} value={e.notes ?? ''} onChange={ev => upd({ notes: ev.target.value })} /></label>
              <label className="field">Diagnosis<input disabled={locked} value={e.diagnosis ?? ''} onChange={ev => upd({ diagnosis: ev.target.value })} placeholder="e.g. Acute viral URTI (J06.9)" /></label>
              <label className="field">Follow-up<input type="date" disabled={locked} value={e.followUp ?? ''} onChange={ev => upd({ followUp: ev.target.value || undefined })} /></label>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Prescription</h3>
              {!locked && <button className="btn secondary sm" onClick={() => upd({ prescription: [...e.prescription, { drug: '', dose: '1 tab', frequency: '1-0-1', duration: '5 days' }] })}><Plus size={14} /> Add medicine</button>}</div>
            {warnings.map(w => <div key={w} className="alert bad" style={{ margin: '12px 16px 0' }}><AlertTriangle size={16} />{w}</div>)}
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Medicine</th><th>Dose</th><th>Frequency</th><th>Duration</th><th>Instructions</th><th /></tr></thead>
                <tbody>
                  {e.prescription.map((r, i) => (
                    <tr key={i}>
                      <td><input disabled={locked} style={{ width: '100%' }} value={r.drug} placeholder="Drug name & strength" onChange={ev => setRx(i, { drug: ev.target.value })} /></td>
                      <td><input disabled={locked} style={{ width: 80 }} value={r.dose ?? ''} onChange={ev => setRx(i, { dose: ev.target.value })} /></td>
                      <td><select disabled={locked} value={r.frequency ?? ''} onChange={ev => setRx(i, { frequency: ev.target.value })}>{FREQ.map(f => <option key={f}>{f}</option>)}</select></td>
                      <td><input disabled={locked} style={{ width: 90 }} value={r.duration ?? ''} onChange={ev => setRx(i, { duration: ev.target.value })} /></td>
                      <td><input disabled={locked} style={{ width: '100%' }} value={r.instructions ?? ''} onChange={ev => setRx(i, { instructions: ev.target.value })} /></td>
                      <td>{!locked && <button className="icon-btn" onClick={() => upd({ prescription: e.prescription.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-pad"><label className="field">Advice<textarea rows={2} disabled={locked} value={e.advice ?? ''} onChange={ev => upd({ advice: ev.target.value })} /></label></div>
          </div>
        </div>

        <div className="stack no-print">
          <div className="ai-box">
            <div className="row"><Sparkles size={18} color="var(--primary)" /><b>Clinical copilot</b><span className="spacer" />
              <button className="btn sm" onClick={() => api.aiSummary(p.id).then(r => setAi(r.points))}>Summarise history</button></div>
            {ai ? <ul>{ai.map((x, i) => <li key={i}>{x}</li>)}</ul> : <div className="small muted" style={{ marginTop: 6 }}>Pulls past visits, medication, allergies and abnormal labs. Medicine safety checks run as you prescribe.</div>}
          </div>
          <div className="card card-pad stack" style={{ gap: 10 }}>
            <b>Quick actions</b>
            <button className="btn secondary" onClick={() => nav('/app/lab?patient=' + p.id)}><FlaskConical size={16} /> Order lab tests</button>
            <button className="btn secondary" onClick={() => nav('/app/patients/' + p.id)}>Open full record</button>
          </div>
        </div>
      </div>

    </>
  )
}
