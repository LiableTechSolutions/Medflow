import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Ban, CheckCircle2, ExternalLink, Palette, Save, Tag, Tv, X } from 'lucide-react'
import { api, Plan, Quote, TenantDetail, TenantRow, Theme } from '../../api'
import { useApp } from '../../app/context'
import { fmtDate, money, PageHead, Switch } from '../../app/ui'
import { EDITIONS, editionLabel, QuoteBox, TenantStatus } from './shared'
import { ThemeSwatch } from '../../app/ThemeSwatch'
import { TempPasswordModal } from '../../app/password'

export default function CustomerDetail() {
  const id = useParams().id!
  const { toast } = useApp()
  const [resetDone, setResetDone] = useState<{ email: string; tempPassword: string } | null>(null)
  const resetUser = async (userId: number, name: string) => {
    if (!window.confirm(`Reset the password for ${name}? They will be signed out and must choose a new password at next sign-in.`)) return
    try { setResetDone(await api.platform.resetTenantUser(id, userId)) } catch (e) { toast((e as Error).message, true) }
  }
  const [d, setD] = useState<TenantDetail | null>(null)
  const [f, setF] = useState<Partial<TenantRow>>({})
  const [plans, setPlans] = useState<Plan[]>([])
  const [themes, setThemes] = useState<Theme[]>([])
  const [quote, setQuote] = useState<Quote | null>(null)
  const [coupon, setCoupon] = useState('')
  const [brand, setBrand] = useState<Record<string, string>>({})
  const load = (x: TenantDetail) => { setD(x); setF(x.tenant); setBrand(x.config ?? {}) }
  useEffect(() => { api.platform.tenant(id).then(load); api.platform.plans().then(setPlans); api.platform.themes().then(t => setThemes(t.filter(x => x.active))) }, [id])
  useEffect(() => {
    if (!f.plan || !f.seats) return
    const t = setTimeout(() => api.platform.quote({ plan: f.plan!, seats: f.seats!, billingCycle: f.billingCycle, mrr: f.listMrr, tenantId: id }).then(setQuote).catch(() => setQuote(null)), 200)
    return () => clearTimeout(t)
  }, [f.plan, f.seats, f.billingCycle, f.listMrr])
  if (!d) return null
  const t = d.tenant
  const plan = plans.find(p => p.code === f.plan)

  const save = async (patch: Partial<TenantRow> = {}) => {
    try { load(await api.platform.update(id, { ...f, mrr: f.listMrr, ...patch })); toast('Customer updated') } catch (e) { toast((e as Error).message, true) }
  }
  const toggle = async (code: string, on: boolean) => load(await api.platform.toggleModule(id, code, on))
  const edition = async (e: string) => { load(await api.platform.applyEdition(id, e)); toast(`Applied ${editionLabel(e)} modules`) }
  const applyCoupon = async () => {
    try { load(await api.platform.applyCoupon(id, coupon.trim())); setCoupon(''); toast('Coupon applied') } catch (e) { toast((e as Error).message, true) }
  }
  const removeCoupon = async () => { load(await api.platform.removeCoupon(id)); toast('Coupon removed') }
  const applyTheme = async (values: Record<string, string>) => {
    try { load(await api.platform.tenantTheme(id, values)); toast('Theme applied to customer workspace') } catch (e) { toast((e as Error).message, true) }
  }

  return (
    <>
      {resetDone && <TempPasswordModal title="Password reset" email={resetDone.email} password={resetDone.tempPassword} onClose={() => setResetDone(null)} />}
      <PageHead title={t.name} sub={<><Link to="/platform/customers">← Customers</Link> · /{t.slug} · since {fmtDate(t.createdAt)} · {t.source === 'SELF_SIGNUP' ? 'self-signup' : 'sales-led'}</>}>
        <TenantStatus s={t.status} />
        <a className="btn secondary" href={`/site?tenant=${t.slug}`} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Website</a>
        <a className="btn secondary" href={`/display/queue?tenant=${t.slug}`} target="_blank" rel="noreferrer"><Tv size={16} /> TV board</a>
        {t.status === 'TRIAL' && <button className="btn" onClick={() => save({ status: 'ACTIVE' })}><CheckCircle2 size={16} /> Convert to paid</button>}
        {t.status === 'SUSPENDED'
          ? <button className="btn" onClick={() => save({ status: 'ACTIVE' })}><CheckCircle2 size={16} /> Reactivate</button>
          : <button className="btn danger" onClick={() => save({ status: 'SUSPENDED' })}><Ban size={16} /> Suspend</button>}
      </PageHead>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        {[['MRR', money(t.mrr), t.discountMrr > 0 ? `List ${money(t.listMrr)} · −${money(t.discountMrr)} discount` : `${t.billingCycle.toLowerCase()} billing`],
          ['Collections processed (30d)', money(d.revenue30d), 'through their billing'],
          ['Patients', t.patients, `${d.doctors} doctors · ${t.users} users`],
          ['Appointments (30d)', t.appointments30d, `${t.modulesOn} modules on`]].map(([k, v, s]) => (
          <div className="card stat" key={k as string}><div><div className="stat-label">{k}</div><div className="stat-value">{v}</div><div className="stat-sub">{s}</div></div></div>
        ))}
      </div>

      <div className="split">
        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>Subscription</h3><button className="btn sm" onClick={() => save()}><Save size={14} /> Save</button></div>
            <div className="card-pad split" style={{ gridTemplateColumns: 'minmax(0, 1.5fr) minmax(min(220px, 100%), 1fr)' }}>
              <div className="form-grid">
                <label className="field">Organisation name<input value={f.name ?? ''} onChange={e => setF({ ...f, name: e.target.value })} /></label>
                <label className="field">Contact email<input value={f.contactEmail ?? ''} onChange={e => setF({ ...f, contactEmail: e.target.value })} /></label>
                <label className="field">Plan<select value={f.plan} onChange={e => setF({ ...f, plan: e.target.value })}>
                  {plans.map(p => <option key={p.code} value={p.code}>{p.name} — {p.price ? `${money(p.price)}/${p.unit}` : 'custom'}{p.active ? '' : ' (retired)'}</option>)}</select></label>
                <label className="field">{plan?.unit === 'centre' ? 'Centres' : 'Seats'}<input type="number" min={1} value={f.seats ?? 1} onChange={e => setF({ ...f, seats: Number(e.target.value) })} /></label>
                {!plan?.price ? <label className="field">Contract value / month (₹)<input type="number" value={f.listMrr ?? 0} onChange={e => setF({ ...f, listMrr: Number(e.target.value) })} /></label>
                  : <label className="field">Billing cycle<select value={f.billingCycle} onChange={e => setF({ ...f, billingCycle: e.target.value })}><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></label>}
                <label className="field">Status<select value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>{['TRIAL', 'ACTIVE', 'SUSPENDED', 'CHURNED'].map(s => <option key={s}>{s}</option>)}</select></label>
                <label className="field">Trial ends<input type="date" value={f.trialEnds ?? ''} onChange={e => setF({ ...f, trialEnds: e.target.value })} /></label>
                <label className="field">City<input value={f.city ?? ''} onChange={e => setF({ ...f, city: e.target.value })} /></label>
                <label className="field full">Account notes<textarea rows={2} value={f.notes ?? ''} onChange={e => setF({ ...f, notes: e.target.value })} /></label>
              </div>
              <div className="stack" style={{ gap: 10 }}>
                <div className="small bold muted">Price preview (before coupon)</div>
                <QuoteBox q={quote} />
                <div className="small bold muted">Coupon</div>
                {t.couponCode ? (
                  <div className="row card" style={{ padding: '8px 10px' }}><Tag size={15} color="var(--primary)" /><b className="mono">{t.couponCode}</b><span className="spacer" />
                    <button className="icon-btn" title="Remove coupon" onClick={removeCoupon}><X size={15} /></button></div>
                ) : (
                  <div className="row" style={{ flexWrap: 'nowrap' }}><input style={{ flex: 1, textTransform: 'uppercase' }} placeholder="Code" value={coupon} onChange={e => setCoupon(e.target.value)} />
                    <button className="btn secondary sm" disabled={!coupon.trim()} onClick={applyCoupon}>Apply</button></div>
                )}
                {d.redemptions.length > 0 && <div className="small muted">History: {d.redemptions.map(r => `${r.code} (${fmtDate(String(r.redeemed_at))})`).join(', ')}</div>}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3><Palette size={16} style={{ verticalAlign: -3 }} /> Theme &amp; branding</h3><span className="small muted">Changes this customer's app, website and prints</span></div>
            <div className="card-pad stack">
              <div className="grid g3">
                {themes.map(th => {
                  const current = brand['theme.primary'] === th.primaryColor && brand['theme.accent'] === th.accentColor
                  return (
                    <button key={th.id} className="card" onClick={() => applyTheme({ templateId: String(th.id) })}
                      style={{ padding: 8, cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left', outline: current ? '2px solid var(--primary)' : 'none' }}>
                      <ThemeSwatch t={th} small /><div className="small bold" style={{ marginTop: 6 }}>{th.name}</div>
                    </button>
                  )
                })}
              </div>
              <div className="form-grid">
                <label className="field">Brand name<input value={brand['brand.name'] ?? ''} onChange={e => setBrand({ ...brand, 'brand.name': e.target.value })} /></label>
                <label className="field">Tagline<input value={brand['brand.tagline'] ?? ''} onChange={e => setBrand({ ...brand, 'brand.tagline': e.target.value })} /></label>
                <label className="field">Primary<input type="color" value={brand['theme.primary'] ?? '#0f766e'} onChange={e => setBrand({ ...brand, 'theme.primary': e.target.value })} style={{ padding: 2, height: 38 }} /></label>
                <label className="field">Accent<input type="color" value={brand['theme.accent'] ?? '#f59e0b'} onChange={e => setBrand({ ...brand, 'theme.accent': e.target.value })} style={{ padding: 2, height: 38 }} /></label>
              </div>
              <button className="btn secondary" style={{ alignSelf: 'flex-start' }} onClick={() => applyTheme(Object.fromEntries(Object.entries(brand).filter(([k]) => ['brand.name', 'brand.tagline', 'theme.primary', 'theme.accent'].includes(k))))}><Save size={15} /> Save custom branding</button>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Licensed modules</h3><div className="small muted">Only licensed modules are visible to this customer. They can switch licensed modules on or off themselves.</div></div>
              <select value="" onChange={e => e.target.value && edition(e.target.value)}><option value="">Apply edition preset…</option>{EDITIONS.map(x => <option key={x.code} value={x.code}>{x.label}</option>)}</select></div>
            <div className="card-pad grid g2">
              {d.modules.map(m => (
                <div key={m.code} className="row card" style={{ padding: '10px 12px' }}>
                  <div style={{ flex: 1 }}><b>{m.name}</b><div className="small muted">{m.description}</div>
                    {m.licensed && <div className="small" style={{ marginTop: 2, color: m.enabled ? 'var(--ok)' : 'var(--muted)' }}>{m.enabled ? 'In use' : 'Licensed · switched off by customer'}</div>}</div>
                  <Switch checked={m.licensed} onChange={v => toggle(m.code, v)} />
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="stack">
          <div className="card card-pad stack" style={{ gap: 8 }}>
            <b>Workspace</b>
            <div className="small"><span className="muted">Edition:</span> {editionLabel(t.edition)}</div>
            <div className="small"><span className="muted">Phone:</span> {t.phone || '—'}</div>
            <div className="small"><span className="muted">Workspace ID:</span> <span className="mono">{t.id}</span></div>
          </div>
          <div className="card">
            <div className="card-head"><h3>Users</h3></div>
            <table className="tbl"><tbody>{d.admins.map(u => (
              <tr key={u.id}><td><b>{u.fullName}</b><div className="small muted">{u.email}</div></td><td className="right"><span className="badge">{u.role}</span>
                <button className="btn ghost sm" style={{ marginLeft: 6 }} onClick={() => resetUser(u.id, u.fullName)}>Reset password</button></td></tr>
            ))}</tbody></table>
            {d.admins.length === 0 && <div className="empty small">No users yet.</div>}
          </div>
        </div>
      </div>
    </>
  )
}
