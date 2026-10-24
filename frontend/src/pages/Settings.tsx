import { useEffect, useState } from 'react'
import { Plus, RotateCcw, Save } from 'lucide-react'
import { api, Doctor, Service, Theme } from '../api'
import { ThemeSwatch } from '../app/ThemeSwatch'
import { applyTheme, Cfg, useApp } from '../app/context'
import { CLIENT } from '../edition'
import { LicensePanel } from '../app/license'
import { initials, Modal, money, PageHead } from '../app/ui'
import { Access, Languages, PrintTemplates, Users } from './SettingsAdmin'
import FieldSettings from './FieldSettings'
import { AuditPanel, DevelopersPanel, MessagingPanel, OnlinePanel, PaymentsPanel } from './SettingsExtras'
import { COUNTRIES } from '../app/phone'

const PRESETS: { name: string; primary: string; accent: string }[] = [
  { name: 'Teal care', primary: '#0f766e', accent: '#f59e0b' },
  { name: 'Ocean', primary: '#1d4ed8', accent: '#06b6d4' },
  { name: 'Royal', primary: '#6d28d9', accent: '#ec4899' },
  { name: 'Crimson', primary: '#be123c', accent: '#f97316' },
  { name: 'Forest', primary: '#15803d', accent: '#eab308' },
  { name: 'Slate', primary: '#334155', accent: '#0ea5e9' },
]
const FONTS = ['Inter', 'Poppins', 'DM Sans']

function Branding() {
  const { cfg, reload, toast } = useApp()
  const [d, setD] = useState<Cfg>(cfg)
  const [templates, setTemplates] = useState<Theme[]>([])
  useEffect(() => setD(cfg), [cfg])
  useEffect(() => { api.themes().then(setTemplates).catch(() => {}) }, [])
  const set = (patch: Cfg) => { const n = { ...d, ...patch }; setD(n); applyTheme(n) }
  // Only what was changed here — sending the whole copy would undo settings others changed meanwhile (WhatsApp, payments …).
  const save = async () => {
    const changed = Object.fromEntries(Object.entries(d).filter(([k, v]) => v !== cfg[k] && !k.startsWith('tenant.')))
    if (Object.keys(changed).length) await api.saveConfig(changed)
    await reload(); toast('Branding saved for all users')
  }
  const reset = () => { setD(cfg); applyTheme(cfg) }
  return (
    <div className="split">
      <div className="stack">
        <div className="card">
          <div className="card-head"><h3>Brand identity</h3></div>
          <div className="card-pad form-grid">
            <label className="field">Product / clinic name<input value={d['brand.name'] ?? ''} onChange={e => set({ 'brand.name': e.target.value })} /></label>
            <label className="field">Tagline<input value={d['brand.tagline'] ?? ''} onChange={e => set({ 'brand.tagline': e.target.value })} /></label>
            <label className="field">Phone<input value={d['brand.phone'] ?? ''} onChange={e => set({ 'brand.phone': e.target.value })} /></label>
            <label className="field">Country (mobile numbers start with its code)<select value={d['phone.country'] || 'IN'} onChange={e => set({ 'phone.country': e.target.value })}>
              {COUNTRIES.map(c => <option key={c.iso} value={c.iso}>{c.name} (+{c.code})</option>)}</select></label>
            <label className="field">Website domain<input placeholder="yourclinic.com" value={d['brand.domain'] ?? ''} onChange={e => set({ 'brand.domain': e.target.value })} /></label>
            <label className="field full">Address<input value={d['brand.address'] ?? ''} onChange={e => set({ 'brand.address': e.target.value })} /></label>
            <label className="field full">Logo URL<input placeholder="https://…/logo.png" value={d['brand.logo'] ?? ''} onChange={e => set({ 'brand.logo': e.target.value })} /></label>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Theme</h3></div>
          <div className="card-pad stack">
            <div><div className="small bold muted" style={{ marginBottom: 8 }}>Presets</div>
              <div className="grid g3">{(templates.length ? templates : PRESETS.map(p => ({ name: p.name, primaryColor: p.primary, accentColor: p.accent } as Theme))).map(p => (
                <button key={p.name} className="card" style={{ padding: 8, cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left', outline: d['theme.primary'] === p.primaryColor && d['theme.accent'] === p.accentColor ? '2px solid var(--primary)' : 'none' }}
                  onClick={() => set({ 'theme.primary': p.primaryColor, 'theme.accent': p.accentColor, ...(p.sidebar ? { 'theme.sidebar': p.sidebar, 'theme.mode': p.mode, 'theme.font': p.font, 'theme.radius': String(p.radius) } : {}) })}>
                  {p.sidebar ? <ThemeSwatch t={p} small /> : <div className="row"><span className="dot" style={{ background: p.primaryColor, width: 14, height: 14 }} /><span className="dot" style={{ background: p.accentColor, width: 14, height: 14 }} /></div>}
                  <div className="small bold" style={{ marginTop: 6 }}>{p.name}</div>{p.description && <div className="small muted">{p.description}</div>}
                </button>))}</div></div>
            <div className="form-grid">
              <label className="field">Primary color<div className="row"><input type="color" value={d['theme.primary'] ?? '#0f766e'} onChange={e => set({ 'theme.primary': e.target.value })} style={{ width: 52, padding: 2 }} /><input value={d['theme.primary'] ?? ''} onChange={e => set({ 'theme.primary': e.target.value })} style={{ flex: 1 }} /></div></label>
              <label className="field">Accent color<div className="row"><input type="color" value={d['theme.accent'] ?? '#f59e0b'} onChange={e => set({ 'theme.accent': e.target.value })} style={{ width: 52, padding: 2 }} /><input value={d['theme.accent'] ?? ''} onChange={e => set({ 'theme.accent': e.target.value })} style={{ flex: 1 }} /></div></label>
              <label className="field">Font<select value={d['theme.font'] ?? 'Inter'} onChange={e => set({ 'theme.font': e.target.value })}>{FONTS.map(f => <option key={f}>{f}</option>)}</select></label>
              <label className="field">Corner radius: {d['theme.radius'] ?? 10}px<input type="range" min={0} max={20} value={d['theme.radius'] ?? 10} onChange={e => set({ 'theme.radius': e.target.value })} /></label>
              <label className="field">Mode<div className="seg">{['light', 'dark'].map(m => <button key={m} className={(d['theme.mode'] ?? 'light') === m ? 'active' : ''} onClick={() => set({ 'theme.mode': m })}>{m}</button>)}</div></label>
              <label className="field">Sidebar<div className="seg">{['dark', 'light'].map(m => <button key={m} className={(d['theme.sidebar'] ?? 'dark') === m ? 'active' : ''} onClick={() => set({ 'theme.sidebar': m })}>{m}</button>)}</div></label>
            </div>
          </div>
        </div>
        <div className="row"><button className="btn" onClick={save}><Save size={16} /> Save branding</button><button className="btn secondary" onClick={reset}><RotateCcw size={16} /> Discard</button></div>
      </div>
      <div className="card card-pad stack">
        <b>Live preview</b>
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <div className="row"><div className="logo">{(d['brand.name'] ?? 'M')[0]}</div><div><b>{d['brand.name']}</b><div className="small muted">{d['brand.tagline']}</div></div></div>
          <div className="row"><button className="btn">Primary</button><button className="btn accent">Accent</button><button className="btn secondary">Secondary</button></div>
          <div className="row"><span className="badge primary">Primary</span><span className="badge ok">Success</span><span className="badge warn">Warning</span><span className="badge bad">Alert</span></div>
          <input placeholder="Input field" />
        </div>
        <div className="small muted">Changes preview instantly. Saving applies them to every user, the public website and the queue TV board.</div>
      </div>
    </div>
  )
}

function Doctors() {
  const { toast } = useApp()
  const [list, setList] = useState<Doctor[]>([])
  const [edit, setEdit] = useState<Doctor | null>(null)
  useEffect(() => { api.doctors().then(setList) }, [])
  const save = async () => { if (!edit?.fullName.trim()) return; setList(await api.saveDoctor(edit)); setEdit(null); toast('Doctor saved') }
  return (
    <div className="card">
      <div className="card-head"><h3>Doctors</h3><button className="btn sm" onClick={() => setEdit({ fullName: '', specialty: '', fee: 500, color: '#0f766e', active: true })}><Plus size={14} /> Add doctor</button></div>
      <table className="tbl">
        <thead><tr><th>Doctor</th><th>Specialty</th><th className="right">Fee</th><th>Status</th></tr></thead>
        <tbody>{list.map(d => (
          <tr key={d.id} className="click" onClick={() => setEdit(d)}>
            <td><div className="row"><div className="avatar" style={{ background: d.color, color: '#fff' }}>{initials(d.fullName)}</div><div><b>{d.fullName}</b><div className="small muted">{d.qualification}</div></div></div></td>
            <td>{d.specialty}</td><td className="right mono">{money(d.fee)}</td><td>{d.active ? <span className="badge ok">Active</span> : <span className="badge">Inactive</span>}</td>
          </tr>))}
        </tbody>
      </table>
      {edit && (
        <Modal title={edit.id ? 'Edit doctor' : 'Add doctor'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field full">Full name<input value={edit.fullName} onChange={e => setEdit({ ...edit, fullName: e.target.value })} /></label>
            <label className="field">Specialty<input value={edit.specialty} onChange={e => setEdit({ ...edit, specialty: e.target.value })} /></label>
            <label className="field">Qualification<input value={edit.qualification ?? ''} onChange={e => setEdit({ ...edit, qualification: e.target.value })} /></label>
            <label className="field">Consultation fee<input type="number" value={edit.fee} onChange={e => setEdit({ ...edit, fee: Number(e.target.value) })} /></label>
            <label className="field">Calendar color<input type="color" value={edit.color} onChange={e => setEdit({ ...edit, color: e.target.value })} /></label>
            <label className="field full">Bio (shown on website)<textarea rows={2} value={edit.bio ?? ''} onChange={e => setEdit({ ...edit, bio: e.target.value })} /></label>
            <label className="row"><input type="checkbox" checked={edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} /> Active — accepts bookings</label>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Services() {
  const { toast } = useApp()
  const [list, setList] = useState<Service[]>([])
  const [edit, setEdit] = useState<Service | null>(null)
  useEffect(() => { api.services().then(setList) }, [])
  const save = async () => { if (!edit?.name.trim() || !edit.code.trim()) return; setList(await api.saveService(edit)); setEdit(null); toast('Service saved') }
  return (
    <div className="card">
      <div className="card-head"><h3>Price list</h3><button className="btn sm" onClick={() => setEdit({ code: '', name: '', category: 'Consultation', price: 0, taxPct: 0 })}><Plus size={14} /> Add service</button></div>
      <table className="tbl">
        <thead><tr><th>Code</th><th>Service</th><th>Category</th><th className="right">Price</th><th className="right">Tax</th></tr></thead>
        <tbody>{list.map(s => (
          <tr key={s.id} className="click" onClick={() => setEdit(s)}><td className="mono small">{s.code}</td><td><b>{s.name}</b></td><td><span className="badge">{s.category}</span></td><td className="right mono">{money(s.price)}</td><td className="right">{s.taxPct}%</td></tr>))}
        </tbody>
      </table>
      {edit && (
        <Modal title={edit.id ? 'Edit service' : 'Add service'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field">Code<input value={edit.code} onChange={e => setEdit({ ...edit, code: e.target.value })} /></label>
            <label className="field">Category<select value={edit.category} onChange={e => setEdit({ ...edit, category: e.target.value })}>{['Consultation', 'Procedure', 'Radiology', 'Package', 'Other'].map(c => <option key={c}>{c}</option>)}</select></label>
            <label className="field full">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Price (₹)<input type="number" value={edit.price} onChange={e => setEdit({ ...edit, price: Number(e.target.value) })} /></label>
            <label className="field">Tax %<input type="number" value={edit.taxPct} onChange={e => setEdit({ ...edit, taxPct: Number(e.target.value) })} /></label>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function Settings() {
  const { t, isAdmin } = useApp()
  const [tab, setTab] = useState('brand')
  const tabs: [string, string][] = [['brand', t('settings.branding')], ['users', t('settings.users')], ['access', t('settings.access')], ['fields', 'Patient & booking fields'],
    ['print', t('settings.print')], ['language', t('settings.language')], ['doctors', t('settings.doctors')], ['services', t('settings.services')],
    ...(isAdmin ? [['messaging', 'Email & SMS'], ['payments', 'Payments'], ['developers', 'Developers'], ['audit', 'Audit log']] as [string, string][] : []),
    ...(CLIENT ? [['license', 'License'] as [string, string]] : [])]
  return (
    <>
      <PageHead title={t('page.settings')} sub="Configure your workspace — everything here is no-code" />
      <div className="tabs">{tabs.map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'brand' && <Branding />}
      {tab === 'users' && <Users />}
      {tab === 'access' && <Access />}
      {tab === 'fields' && <FieldSettings />}
      {tab === 'print' && <PrintTemplates />}
      {tab === 'language' && <Languages />}
      {tab === 'doctors' && <Doctors />}
      {tab === 'services' && <Services />}
      {tab === 'messaging' && <MessagingPanel />}
      {tab === 'payments' && <PaymentsPanel />}
      {tab === 'developers' && <DevelopersPanel />}
      {tab === 'audit' && <AuditPanel />}
      {tab === 'license' && <><LicensePanel /><OnlinePanel /></>}
    </>
  )
}
