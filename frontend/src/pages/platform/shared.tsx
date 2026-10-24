import { useEffect, useState } from 'react'
import { Copy, KeyRound, Tag } from 'lucide-react'
import { api, NewTenant, Plan, Quote, Theme } from '../../api'
import { useApp } from '../../app/context'
import { Modal, money } from '../../app/ui'

export const EDITIONS: { code: string; label: string }[] = [
  { code: 'SOLO', label: 'Solo practice' },
  { code: 'CLINIC', label: 'Multi-specialty clinic' },
  { code: 'LAB', label: 'Diagnostic lab' },
  { code: 'PHARMACY', label: 'Pharmacy' },
  { code: 'HOSPITAL', label: 'Hospital' },
]
export const editionLabel = (c: string) => EDITIONS.find(e => e.code === c)?.label ?? c

const TONE: Record<string, string> = { ACTIVE: 'ok', TRIAL: 'info', SUSPENDED: 'bad', CHURNED: 'bad' }
export function TenantStatus({ s }: { s: string }) {
  return <span className={'badge ' + (TONE[s] ?? '')}>{s.toLowerCase().replace(/^\w/, c => c.toUpperCase())}</span>
}

/** Price breakdown shared by provisioning and the customer page. */
export function QuoteBox({ q }: { q: Quote | null }) {
  if (!q) return null
  return (
    <div className="card card-pad small stack" style={{ gap: 4 }}>
      <div className="row"><span>{q.planName} · {q.seats} {q.unit}{q.seats > 1 ? 's' : ''}</span><span className="spacer" /><span className="mono">{money(q.listMonthly)}</span></div>
      {q.cycleDiscount > 0 && <div className="row" style={{ color: 'var(--ok)' }}><span>Yearly discount</span><span className="spacer" /><span className="mono">− {money(q.cycleDiscount)}</span></div>}
      {q.couponValid && <div className="row" style={{ color: 'var(--ok)' }}><span>{q.couponCode} ({q.couponSummary})</span><span className="spacer" /><span className="mono">− {money(q.couponDiscount)}</span></div>}
      <div className="row bold"><span>First month</span><span className="spacer" /><span className="mono">{money(q.firstMonth)}</span></div>
      <div className="row"><span>Recurring MRR</span><span className="spacer" /><span className="mono">{money(q.mrr)}</span></div>
      {q.cycle === 'YEARLY' && <div className="row muted"><span>Billed yearly</span><span className="spacer" /><span className="mono">{money(q.billedPerCycle)}</span></div>}
    </div>
  )
}

type Created = { name: string; slug: string; adminEmail: string; tempPassword?: string; id: string }

/** Provision a new customer workspace; shows sign-in details afterwards. */
export function NewCustomerModal({ initial, onClose, onCreated }: {
  initial?: Partial<NewTenant>; onClose: () => void; onCreated: (id: string) => void
}) {
  const { toast } = useApp()
  const [plans, setPlans] = useState<Plan[]>([])
  const [themes, setThemes] = useState<Theme[]>([])
  const [f, setF] = useState<NewTenant>({ name: '', edition: 'CLINIC', plan: 'CLINIC', seats: 3, adminEmail: '', adminName: '', city: '', trialDays: 14, billingCycle: 'MONTHLY', ...initial })
  const [coupon, setCoupon] = useState('')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [slug, setSlug] = useState<{ slug: string; available: boolean } | null>(null)
  const [setPassword, setSetPassword] = useState(false)
  const [created, setCreated] = useState<Created | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.platform.plans().then(p => setPlans(p.filter(x => x.active)))
    api.platform.themes().then(t => { setThemes(t.filter(x => x.active)); setF(x => ({ ...x, themeId: x.themeId ?? t.find(y => y.isDefault)?.id })) })
  }, [])
  const set = (patch: Partial<NewTenant>) => setF(x => ({ ...x, ...patch }))
  const plan = plans.find(p => p.code === f.plan)
  useEffect(() => {
    if (!f.plan) return
    const t = setTimeout(() => api.platform.quote({ plan: f.plan, seats: f.seats, billingCycle: f.billingCycle, couponCode: f.couponCode, mrr: f.mrr }).then(setQuote).catch(() => setQuote(null)), 200)
    return () => clearTimeout(t)
  }, [f.plan, f.seats, f.billingCycle, f.couponCode, f.mrr])
  const slugSource = f.slug || f.name
  useEffect(() => {
    if (slugSource.trim().length < 3) { setSlug(null); return }
    const t = setTimeout(() => api.platform.slug(slugSource).then(setSlug).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [slugSource])

  const save = async () => {
    if (!f.name.trim() || !f.adminEmail.includes('@')) return toast('Organisation name and admin email are required', true)
    if (f.couponCode && quote && !quote.couponValid) return toast(quote.couponMessage ?? 'Coupon is not valid', true)
    setBusy(true)
    try {
      const r = await api.platform.provision({ ...f, slug: slug?.slug, adminPassword: setPassword ? f.adminPassword : undefined })
      setCreated({ name: r.tenant.name, slug: r.tenant.slug, adminEmail: r.adminEmail, tempPassword: r.tempPassword ?? undefined, id: r.tenant.id })
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const copy = (t: string) => { navigator.clipboard?.writeText(t).then(() => toast('Copied')).catch(() => {}) }

  if (created) {
    const rows: [string, string][] = [['Sign-in URL', `${location.origin}/login`], ['Email', created.adminEmail]]
    if (created.tempPassword) rows.push(['Temporary password', created.tempPassword])
    rows.push(['Public website', `${location.origin}/site?tenant=${created.slug}`])
    return (
      <Modal title="Workspace ready" onClose={() => onCreated(created.id)} footer={<button className="btn" onClick={() => onCreated(created.id)}>Open customer</button>}>
        <div className="stack">
          <div className="alert info"><KeyRound size={18} /><div><b>{created.name}</b> is live. {created.tempPassword ? 'Share these sign-in details — the password is shown only once.' : 'The admin can sign in with the password you set.'}</div></div>
          <div className="card card-pad stack" style={{ gap: 10 }}>
            {rows.map(([k, v]) => (
              <div className="row" key={k}><span className="muted small" style={{ width: 140 }}>{k}</span><b className="mono" style={{ flex: 1, wordBreak: 'break-all' }}>{v}</b>
                <button className="icon-btn" onClick={() => copy(v)} title="Copy"><Copy size={15} /></button></div>
            ))}
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="New customer workspace" wide onClose={onClose}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>{f.trialDays > 0 ? `${f.trialDays}-day trial, then ` : ''}{quote ? `${money(quote.firstMonth)} first month` : ''}</span>
        <button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || (slug !== null && !slug.available)} onClick={save}>{busy ? 'Provisioning…' : 'Create workspace'}</button></>}>
      <div className="split" style={{ ['--cols' as string]: 'minmax(0, 1.5fr) minmax(min(240px, 100%), 1fr)' }}>
        <div className="form-grid">
          <div className="full small bold muted">Organisation</div>
          <label className="field">Organisation name<input autoFocus value={f.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Green Valley Clinic" /></label>
          <label className="field">Workspace URL<input value={f.slug ?? ''} placeholder={slug?.slug || 'auto from name'} onChange={e => set({ slug: e.target.value })} />
            {slug && <span className="small" style={{ color: slug.available ? 'var(--ok)' : 'var(--bad)', fontWeight: 500 }}>{slug.available ? `✓ /${slug.slug} available` : `✗ /${slug.slug} taken`}</span>}</label>
          <label className="field">City<input value={f.city ?? ''} onChange={e => set({ city: e.target.value })} /></label>
          <label className="field">Phone<input value={f.phone ?? ''} onChange={e => set({ phone: e.target.value })} /></label>

          <div className="full small bold muted" style={{ marginTop: 6 }}>Subscription</div>
          <label className="field">Edition<select value={f.edition} onChange={e => set({ edition: e.target.value })}>{EDITIONS.map(x => <option key={x.code} value={x.code}>{x.label}</option>)}</select></label>
          <label className="field">Plan<select value={f.plan} onChange={e => set({ plan: e.target.value })}>
            {plans.map(p => <option key={p.code} value={p.code}>{p.name} — {p.price ? `${money(p.price)}/${p.unit}` : 'custom'}</option>)}</select></label>
          <label className="field">{plan?.unit === 'centre' ? 'Centres' : 'Seats'}<input type="number" min={1} value={f.seats} onChange={e => set({ seats: Math.max(1, Number(e.target.value)) })} /></label>
          {!plan?.price ? <label className="field">Contract value / month (₹)<input type="number" value={f.mrr ?? ''} onChange={e => set({ mrr: Number(e.target.value) })} /></label>
            : <label className="field">Billing cycle<div className="seg">{['MONTHLY', 'YEARLY'].map(c => <button type="button" key={c} className={f.billingCycle === c ? 'active' : ''} onClick={() => set({ billingCycle: c })}>{c.toLowerCase()}</button>)}</div></label>}
          <label className="field">Trial<select value={f.trialDays} onChange={e => set({ trialDays: Number(e.target.value) })}>
            <option value={0}>No trial — active now</option><option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select></label>
          <label className="field">Coupon
            <div className="row" style={{ flexWrap: 'nowrap' }}><input style={{ flex: 1, textTransform: 'uppercase' }} value={coupon} onChange={e => setCoupon(e.target.value)} placeholder="Optional" />
              <button type="button" className="btn secondary" onClick={() => set({ couponCode: coupon.trim().toUpperCase() || undefined })}><Tag size={14} /> Apply</button></div>
            {f.couponCode && quote && <span className="small" style={{ color: quote.couponValid ? 'var(--ok)' : 'var(--bad)', fontWeight: 500 }}>{quote.couponMessage}</span>}</label>

          <div className="full small bold muted" style={{ marginTop: 6 }}>First admin</div>
          <label className="field">Admin name<input value={f.adminName ?? ''} onChange={e => set({ adminName: e.target.value })} /></label>
          <label className="field">Admin email<input type="email" value={f.adminEmail} onChange={e => set({ adminEmail: e.target.value })} /></label>
          <label className="row small full"><input type="checkbox" checked={setPassword} onChange={e => setSetPassword(e.target.checked)} /> Set the password myself (otherwise a one-time password is generated)</label>
          {setPassword && <label className="field">Password (min 8)<input type="password" value={f.adminPassword ?? ''} onChange={e => set({ adminPassword: e.target.value })} /></label>}
        </div>
        <div className="stack">
          <QuoteBox q={quote} />
          <div className="small bold muted">Theme</div>
          <div className="grid g2">
            {themes.map(t => (
              <button type="button" key={t.id} onClick={() => set({ themeId: t.id })} className="card row" style={{ padding: 8, cursor: 'pointer', font: 'inherit', color: 'inherit', outline: f.themeId === t.id ? '2px solid var(--primary)' : 'none' }}>
                <span className="dot" style={{ background: t.primaryColor, width: 14, height: 14 }} /><span className="dot" style={{ background: t.accentColor, width: 14, height: 14 }} /><span className="small">{t.name}</span>
              </button>
            ))}
          </div>
          <div className="small muted">Creates the workspace with edition modules, theme, price list, lab catalog, queues, a published website, role permissions and the first admin.</div>
        </div>
      </div>
    </Modal>
  )
}
