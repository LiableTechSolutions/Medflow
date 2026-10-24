import { useEffect, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { api, Plan, TenantRow } from '../../api'
import { useApp } from '../../app/context'
import { Modal, money, PageHead, Switch } from '../../app/ui'
import { EDITIONS } from './shared'

const EDITION_MODULES: Record<string, string[]> = {
  SOLO: ['Patients', 'Appointments', 'Queue', 'OPD / EMR', 'Billing', 'Website', 'Reports'],
  CLINIC: ['Patients', 'Appointments', 'Queue', 'OPD / EMR', 'Billing', 'Pharmacy', 'Laboratory', 'Website', 'Reports', 'CRM'],
  LAB: ['Patients', 'Queue', 'Laboratory', 'Billing', 'Website', 'Reports'],
  PHARMACY: ['Patients', 'Pharmacy', 'Billing', 'Reports'],
  HOSPITAL: ['All modules incl. IPD, OT, HR and AI'],
}
const BLANK: Plan = { code: '', name: '', price: 0, unit: 'doctor', description: '', features: '', trialDays: 14, selfServe: true, active: true, sortOrder: 10 }

export default function Plans() {
  const { toast } = useApp()
  const [plans, setPlans] = useState<Plan[]>([])
  const [tenants, setTenants] = useState<TenantRow[]>([])
  const [edit, setEdit] = useState<(Plan & { isNew?: boolean }) | null>(null)
  useEffect(() => { api.platform.plans().then(setPlans); api.platform.tenants().then(setTenants) }, [])
  const save = async () => {
    if (!edit) return
    try { setPlans(await api.platform.savePlan(edit)); setEdit(null); toast('Plan saved — new quotes use the new price') } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <>
      <PageHead title="Plans & editions" sub="Plans decide billing; editions decide which modules a new workspace starts with">
        <button className="btn" onClick={() => setEdit({ ...BLANK, isNew: true })}><Plus size={16} /> New plan</button>
      </PageHead>
      <div className="grid g4" style={{ marginBottom: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }}>
        {plans.map(p => {
          const on = tenants.filter(t => t.plan === p.code && t.status === 'ACTIVE')
          return (
            <div className="card card-pad stack" key={p.code} style={{ gap: 8, cursor: 'pointer', opacity: p.active ? 1 : .55 }} onClick={() => setEdit(p)}>
              <div className="row"><b style={{ fontSize: 16 }}>{p.name}</b><span className="mono small muted">{p.code}</span><span className="spacer" /><span className="badge">{on.length} active</span></div>
              <div className="muted small">{p.description}</div>
              <div className="stat-value">{p.price ? money(p.price) : 'Custom'}<span className="small muted"> {p.price ? `/ ${p.unit} / month` : 'contract'}</span></div>
              <div className="row" style={{ gap: 6 }}>
                {p.selfServe ? <span className="badge ok">Online signup</span> : <span className="badge">Sales only</span>}
                <span className="badge info">{p.trialDays}-day trial</span>{!p.active && <span className="badge bad">Retired</span>}
              </div>
              <ul className="small" style={{ margin: 0, paddingLeft: 16 }}>{(p.features ?? '').split('|').filter(Boolean).map(f => <li key={f}>{f}</li>)}</ul>
              <div className="small muted">MRR on plan: <b style={{ color: 'var(--text)' }}>{money(on.reduce((s, t) => s + Number(t.mrr), 0))}</b></div>
            </div>
          )
        })}
      </div>
      <div className="card">
        <div className="card-head"><h3>Editions</h3><span className="small muted">Module presets applied when a workspace is created</span></div>
        <table className="tbl">
          <thead><tr><th>Edition</th><th>Modules switched on</th><th className="right">Customers</th></tr></thead>
          <tbody>{EDITIONS.map(e => (
            <tr key={e.code}><td><b>{e.label}</b><div className="small muted mono">{e.code}</div></td>
              <td><div className="row" style={{ gap: 6 }}>{EDITION_MODULES[e.code].map(m => <span key={m} className="badge primary"><Check size={11} />{m}</span>)}</div></td>
              <td className="right mono">{tenants.filter(t => t.edition === e.code).length}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {edit && (
        <Modal title={edit.isNew ? 'New plan' : `Edit ${edit.name}`} wide onClose={() => setEdit(null)}
          footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save plan</button></>}>
          <div className="form-grid">
            <label className="field">Code<input value={edit.code} disabled={!edit.isNew} onChange={e => setEdit({ ...edit, code: e.target.value.toUpperCase() })} placeholder="e.g. CLINIC_PRO" /></label>
            <label className="field">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Price per unit / month (₹)<input type="number" placeholder="Leave empty for custom contract" value={edit.price ?? ''} onChange={e => setEdit({ ...edit, price: e.target.value === '' ? null : Number(e.target.value) })} /></label>
            <label className="field">Billing unit<select value={edit.unit} onChange={e => setEdit({ ...edit, unit: e.target.value })}>{['doctor', 'centre', 'branch', 'bed', 'user', 'contract'].map(u => <option key={u}>{u}</option>)}</select></label>
            <label className="field full">Description<input value={edit.description ?? ''} onChange={e => setEdit({ ...edit, description: e.target.value })} /></label>
            <label className="field full">Features (one per line — shown on pricing and signup)<textarea rows={5} value={(edit.features ?? '').split('|').join('\n')} onChange={e => setEdit({ ...edit, features: e.target.value.split('\n').map(x => x.trim()).filter(Boolean).join('|') })} /></label>
            <label className="field">Trial days<input type="number" min={0} value={edit.trialDays} onChange={e => setEdit({ ...edit, trialDays: Number(e.target.value) })} /></label>
            <label className="field">Sort order<input type="number" value={edit.sortOrder} onChange={e => setEdit({ ...edit, sortOrder: Number(e.target.value) })} /></label>
            <div className="row"><Switch checked={edit.selfServe} onChange={v => setEdit({ ...edit, selfServe: v })} /> Available on online signup</div>
            <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active (retired plans keep existing customers)</div>
            <div className="full small muted">Price changes apply to new quotes and to customers the next time their subscription is saved.</div>
          </div>
        </Modal>
      )}
    </>
  )
}
