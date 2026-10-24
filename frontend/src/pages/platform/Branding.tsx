import { useEffect, useState } from 'react'
import { Plus, Save, Star } from 'lucide-react'
import { api, Theme } from '../../api'
import { useApp } from '../../app/context'
import { Modal, PageHead, Switch } from '../../app/ui'
import { usePlatformBrand } from './PlatformLayout'
import { ThemeSwatch } from '../../app/ThemeSwatch'

const FONTS = ['Inter', 'Poppins', 'DM Sans']
const BLANK: Theme = { name: '', description: '', primaryColor: '#0f766e', accentColor: '#f59e0b', sidebar: 'dark', mode: 'light', font: 'Inter', radius: 10, isDefault: false, active: true, sortOrder: 10 }

export default function PlatformBranding() {
  const { toast } = useApp()
  const { reloadBrand } = usePlatformBrand()
  const [tab, setTab] = useState('themes')
  const [s, setS] = useState<Record<string, string>>({})
  const [themes, setThemes] = useState<Theme[]>([])
  const [edit, setEdit] = useState<Theme | null>(null)
  useEffect(() => { api.platform.settings().then(setS); api.platform.themes().then(setThemes) }, [])
  const set = (k: string, v: string) => setS({ ...s, [k]: v })
  const saveSettings = async (prefixes: string[]) => {
    const vals = Object.fromEntries(Object.entries(s).filter(([k]) => prefixes.some(p => k.startsWith(p))))
    setS(await api.platform.saveSettings(vals)); reloadBrand(); toast('Saved')
  }
  const saveTheme = async () => {
    if (!edit?.name.trim()) return toast('Theme name is required', true)
    try { setThemes(await api.platform.saveTheme(edit)); setEdit(null); toast('Theme template saved') } catch (e) { toast((e as Error).message, true) }
  }
  const color = (k: string, label: string) => (
    <label className="field">{label}<div className="row" style={{ flexWrap: 'nowrap' }}><input type="color" value={s[k] ?? '#000000'} onChange={e => set(k, e.target.value)} style={{ width: 52, padding: 2 }} /><input value={s[k] ?? ''} onChange={e => set(k, e.target.value)} style={{ flex: 1 }} /></div></label>
  )

  return (
    <>
      <PageHead title="Branding & themes" sub="Your own brand, the product website, signup rules and the theme library clinics choose from" />
      <div className="tabs">{[['themes', 'Clinic theme templates'], ['console', 'Control Center'], ['website', 'Product website'], ['signup', 'Signup & billing']].map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === 'themes' && (
        <>
          <div className="row" style={{ marginBottom: 12 }}><span className="muted small">Templates appear in signup and in every clinic's Settings → Branding. The default is applied to new workspaces.</span><span className="spacer" />
            <button className="btn" onClick={() => setEdit({ ...BLANK })}><Plus size={16} /> New template</button></div>
          <div className="grid g3">
            {themes.map(t => (
              <div key={t.id} className="card card-pad stack" style={{ gap: 10, opacity: t.active ? 1 : .55, cursor: 'pointer' }} onClick={() => setEdit(t)}>
                <ThemeSwatch t={t} />
                <div className="row"><b>{t.name}</b>{t.isDefault && <span className="badge primary"><Star size={11} /> Default</span>}{!t.active && <span className="badge">Hidden</span>}<span className="spacer" /><span className="small muted">{t.font}</span></div>
                <div className="small muted">{t.description}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'console' && (
        <div className="card card-pad stack" style={{ maxWidth: 760 }}>
          <div className="form-grid">
            <label className="field">Product name<input value={s['platform.name'] ?? ''} onChange={e => set('platform.name', e.target.value)} /></label>
            <label className="field">Tagline<input value={s['platform.tagline'] ?? ''} onChange={e => set('platform.tagline', e.target.value)} /></label>
            {color('platform.primary', 'Control Center primary')}
            {color('platform.accent', 'Control Center accent')}
            {color('platform.sidebar', 'Sidebar background')}
          </div>
          <div className="small muted">Used for this Control Center and as the brand on login and signup pages.</div>
          <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => saveSettings(['platform.'])}><Save size={16} /> Save</button>
        </div>
      )}

      {tab === 'website' && (
        <div className="split">
          <div className="card card-pad stack">
            <div className="form-grid">
              {color('landing.primary', 'Website primary')}
              {color('landing.accent', 'Website accent')}
              <label className="field full">Hero headline<input value={s['landing.heroTitle'] ?? ''} onChange={e => set('landing.heroTitle', e.target.value)} /></label>
              <label className="field full">Hero sub-text<textarea rows={3} value={s['landing.heroSub'] ?? ''} onChange={e => set('landing.heroSub', e.target.value)} /></label>
            </div>
            <div className="row"><button className="btn" onClick={() => saveSettings(['landing.'])}><Save size={16} /> Save</button><a className="btn secondary" href="/" target="_blank" rel="noreferrer">Open website</a></div>
          </div>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: 28, background: `linear-gradient(135deg, color-mix(in srgb, ${s['landing.primary'] ?? '#0f766e'} 14%, #fff), #fff)` }}>
              <span className="badge" style={{ background: '#fff', color: s['landing.primary'] }}>Preview</span>
              <h2 style={{ fontSize: 26, marginTop: 12, color: '#0b1716' }}>{s['landing.heroTitle']}</h2>
              <p style={{ color: '#5f6f6d' }}>{s['landing.heroSub']}</p>
              <div className="row"><span className="btn" style={{ background: s['landing.primary'] }}>Start free trial</span><span className="btn" style={{ background: s['landing.accent'], color: '#111' }}>Book a demo</span></div>
            </div>
          </div>
        </div>
      )}

      {tab === 'signup' && (
        <div className="card card-pad stack" style={{ maxWidth: 680 }}>
          <div className="row"><Switch checked={s['signup.enabled'] !== 'false'} onChange={v => set('signup.enabled', String(v))} /> <b>Allow self-service signup</b></div>
          <div className="small muted">When off, /signup asks visitors to contact sales. You can still create customers from the Customers page.</div>
          <div className="form-grid">
            <label className="field">Free trial length (days)<input type="number" min={0} max={90} value={s['signup.trialDays'] ?? '14'} onChange={e => set('signup.trialDays', e.target.value)} /></label>
            <label className="field">Yearly billing discount (%)<input type="number" min={0} max={50} value={s['billing.yearlyDiscountPct'] ?? '20'} onChange={e => set('billing.yearlyDiscountPct', e.target.value)} /></label>
          </div>
          <div className="small muted">Plans shown on signup are the active, self-serve plans in Plans &amp; editions. Coupons are managed under Coupons.</div>
          <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => saveSettings(['signup.', 'billing.'])}><Save size={16} /> Save</button>
        </div>
      )}

      {edit && (
        <Modal title={edit.id ? `Edit ${edit.name}` : 'New theme template'} wide onClose={() => setEdit(null)}
          footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={saveTheme}>Save template</button></>}>
          <div className="split" style={{ ['--cols' as string]: '1fr 1fr' }}>
            <div className="form-grid">
              <label className="field full">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className="field full">Description<input value={edit.description ?? ''} onChange={e => setEdit({ ...edit, description: e.target.value })} /></label>
              <label className="field">Primary<input type="color" value={edit.primaryColor} onChange={e => setEdit({ ...edit, primaryColor: e.target.value })} style={{ padding: 2, height: 38 }} /></label>
              <label className="field">Accent<input type="color" value={edit.accentColor} onChange={e => setEdit({ ...edit, accentColor: e.target.value })} style={{ padding: 2, height: 38 }} /></label>
              <label className="field">Sidebar<select value={edit.sidebar} onChange={e => setEdit({ ...edit, sidebar: e.target.value })}><option value="dark">Dark</option><option value="light">Light</option></select></label>
              <label className="field">Mode<select value={edit.mode} onChange={e => setEdit({ ...edit, mode: e.target.value })}><option value="light">Light</option><option value="dark">Dark</option></select></label>
              <label className="field">Font<select value={edit.font} onChange={e => setEdit({ ...edit, font: e.target.value })}>{FONTS.map(f => <option key={f}>{f}</option>)}</select></label>
              <label className="field">Corner radius: {edit.radius}px<input type="range" min={0} max={20} value={edit.radius} onChange={e => setEdit({ ...edit, radius: Number(e.target.value) })} /></label>
              <label className="field">Sort order<input type="number" value={edit.sortOrder} onChange={e => setEdit({ ...edit, sortOrder: Number(e.target.value) })} /></label>
              <div />
              <div className="row"><Switch checked={edit.isDefault} onChange={v => setEdit({ ...edit, isDefault: v })} /> Default for new workspaces</div>
              <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Visible to clinics</div>
            </div>
            <div className="stack"><b className="small muted">Preview</b><ThemeSwatch t={edit} /></div>
          </div>
        </Modal>
      )}
    </>
  )
}
