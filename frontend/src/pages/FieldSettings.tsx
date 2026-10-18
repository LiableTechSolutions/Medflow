import { useEffect, useState } from 'react'
import { ClipboardList } from 'lucide-react'
import { api, FieldMode, FieldRule } from '../api'
import { useApp } from '../app/context'
import { invalidateFieldRules } from '../app/patientForms'
import { Switch } from '../app/ui'

const FORMS: [string, string, string][] = [
  ['booking', 'Website booking', 'What patients fill in on your public website. No patient record is created until they arrive.'],
  ['desk', 'Desk booking', 'Booking by phone or at the front desk for someone who is not registered yet.'],
  ['patient', 'Patient registration', 'The full patient record, filled in at registration (usually at check-in).'],
]
const MODES: [FieldMode, string][] = [['HIDDEN', 'Hidden'], ['OPTIONAL', 'Optional'], ['REQUIRED', 'Required']]

/** Settings → Patient & booking fields: Hidden / Optional / Required per field and form. */
export default function FieldSettings() {
  const { toast, cfg, reload } = useApp()
  const [rules, setRules] = useState<Record<string, FieldRule[]> | null>(null)
  useEffect(() => { api.fields().then(setRules) }, [])
  if (!rules) return null
  const set = async (form: string, key: string, mode: FieldMode) => {
    try { setRules(await api.setField(form, key, mode)); invalidateFieldRules() } catch (e) { toast((e as Error).message, true) }
  }
  const autoMatch = cfg['booking.autoMatch'] === 'true'
  return (
    <div className="stack">
      <div className="card card-pad row" style={{ alignItems: 'flex-start' }}>
        <ClipboardList size={20} className="muted" />
        <div style={{ flex: 1 }}><b>Name is always required.</b> Everything else is up to you. A mobile number can be shared by a whole family,
          and can be changed, removed or separated later from the patient record. Rules are enforced by the server as well as on screen.</div>
      </div>
      <div className="grid g3" style={{ alignItems: 'start' }}>
        {FORMS.map(([form, title, help]) => (
          <div key={form} className="card">
            <div className="card-head"><h3>{title}</h3></div>
            <div className="card-pad small muted" style={{ paddingBottom: 0 }}>{help}</div>
            <table className="tbl">
              <tbody>
                <tr><td><b>Full name</b></td><td className="right"><span className="badge primary">Always required</span></td></tr>
                {rules[form].map(f => (
                  <tr key={f.key}>
                    <td>{f.label}</td>
                    <td className="right">
                      <div className="seg" style={{ padding: 2 }}>{MODES.map(([m, l]) =>
                        <button key={m} className={f.mode === m ? 'active' : ''} style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => set(form, f.key, m)}>{l}</button>)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="card card-pad row">
        <Switch checked={autoMatch} onChange={async v => { await api.saveConfig({ 'booking.autoMatch': String(v) }); await reload(); toast('Saved') }} />
        <div><b>Link website bookings to existing patients automatically</b>
          <div className="small muted">Only when exactly one patient has the same mobile number <i>and</i> name. Otherwise the desk picks the right person at check-in (safer when families share a number).</div></div>
      </div>
    </div>
  )
}
