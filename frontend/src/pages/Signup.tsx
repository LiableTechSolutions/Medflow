import { FormEvent, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Building, Check, CheckCircle2, FlaskConical, Hospital, Loader2, Store, Stethoscope, Tag, X } from 'lucide-react'
import { api, Plan, Quote, Signup as SignupBody, Theme } from '../api'
import { useApp } from '../app/context'
import { money } from '../app/ui'

const EDITIONS = [
  { code: 'SOLO', label: 'Solo doctor', text: 'Single doctor practice', icon: <Stethoscope size={22} />, plan: 'SOLO' },
  { code: 'CLINIC', label: 'Multi-specialty clinic', text: 'Many doctors, lab & pharmacy', icon: <Building size={22} />, plan: 'CLINIC' },
  { code: 'LAB', label: 'Diagnostic lab', text: 'Collection centres & reporting', icon: <FlaskConical size={22} />, plan: 'DIAGNOSTICS' },
  { code: 'PHARMACY', label: 'Pharmacy', text: 'Retail or hospital pharmacy', icon: <Store size={22} />, plan: 'SOLO' },
  { code: 'HOSPITAL', label: 'Hospital / chain', text: 'IPD, multi-branch — talk to sales', icon: <Hospital size={22} />, plan: 'ENTERPRISE' },
]
const STEPS = ['Your organisation', 'Plan & pricing', 'Workspace', 'Your account']

export default function Signup() {
  const nav = useNavigate()
  const { adoptSession } = useApp()
  const [params] = useSearchParams()
  const [step, setStep] = useState(0)
  const [plans, setPlans] = useState<Plan[]>([])
  const [themes, setThemes] = useState<Theme[]>([])
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [f, setF] = useState<SignupBody>({
    organisation: '', edition: 'CLINIC', plan: params.get('plan') ?? 'CLINIC', seats: 3, billingCycle: 'MONTHLY',
    couponCode: params.get('coupon') ?? '', fullName: '', email: '', password: '', acceptTerms: false,
  })
  const [quote, setQuote] = useState<Quote | null>(null)
  const [couponInput, setCouponInput] = useState(params.get('coupon') ?? '')
  const [slug, setSlug] = useState<{ slug: string; available: boolean } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<SignupBody>) => setF(x => ({ ...x, ...patch }))

  useEffect(() => {
    api.signupOptions().then(o => {
      setPlans(o.plans); setThemes(o.themes); setSettings(o.settings)
      set({ themeId: o.themes.find(t => t.isDefault)?.id })
      const r = document.documentElement
      if (o.settings['landing.primary']) r.style.setProperty('--primary', o.settings['landing.primary'])
      if (o.settings['landing.accent']) r.style.setProperty('--accent', o.settings['landing.accent'])
      r.dataset.mode = 'light'
    })
    document.title = 'Start your free trial'
  }, [])
  const selfServe = plans.filter(p => p.selfServe)
  const plan = plans.find(p => p.code === f.plan)
  useEffect(() => {
    if (!plan || !plan.selfServe) { setQuote(null); return }
    const t = setTimeout(() => api.signupQuote({ plan: f.plan, seats: f.seats, billingCycle: f.billingCycle, couponCode: f.couponCode || undefined }).then(setQuote).catch(() => {}), 200)
    return () => clearTimeout(t)
  }, [f.plan, f.seats, f.billingCycle, f.couponCode, plan?.code])
  const slugSource = f.slug || f.organisation
  useEffect(() => {
    if (slugSource.trim().length < 3) { setSlug(null); return }
    const t = setTimeout(() => api.signupSlug(slugSource).then(setSlug).catch(() => {}), 300)
    return () => clearTimeout(t)
  }, [slugSource])

  const trialDays = Number(settings['signup.trialDays'] ?? plan?.trialDays ?? 14)
  const yearlyPct = Number(settings['billing.yearlyDiscountPct'] ?? 20)
  const enterprise = f.edition === 'HOSPITAL' || (plan && !plan.selfServe)
  const canNext = useMemo(() => {
    if (step === 0) return !!f.edition && !enterprise
    if (step === 1) return !!plan?.selfServe && f.seats >= 1
    if (step === 2) return f.organisation.trim().length >= 2 && !!slug?.available
    return f.fullName.trim().length > 1 && f.email.includes('@') && f.password.length >= 8 && f.acceptTerms
  }, [step, f, plan, slug, enterprise])

  const pickEdition = (code: string, planCode: string) => {
    const p = plans.find(x => x.code === planCode)
    set({ edition: code, plan: p?.selfServe ? planCode : (selfServe[0]?.code ?? planCode), seats: code === 'SOLO' || code === 'PHARMACY' ? 1 : 3 })
  }
  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (step < 3) { if (canNext) setStep(step + 1); return }
    if (!canNext) return
    setBusy(true); setErr('')
    try {
      const r = await api.signup({ ...f, slug: slug?.slug, couponCode: quote?.couponValid ? f.couponCode : undefined })
      await adoptSession(r.token, r.user)
      nav('/app?welcome=1')
    } catch (ex) { setErr((ex as Error).message) } finally { setBusy(false) }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(160deg, color-mix(in srgb, var(--primary) 8%, #fff), #f6f8f9 50%)' }}>
      <div style={{ maxWidth: 1120, margin: '0 auto', padding: '24px 20px 60px' }}>
        <div className="row" style={{ marginBottom: 28 }}>
          <Link to="/" className="row" style={{ gap: 10, color: 'var(--text)' }}><div className="logo">{(settings['platform.name'] ?? 'M')[0]}</div><b style={{ fontSize: 18 }}>{settings['platform.name'] ?? 'MedFlow'}</b></Link>
          <span className="spacer" /><span className="muted small">Already have a workspace?</span><Link to="/login" className="btn secondary sm">Sign in</Link>
        </div>

        {settings['signup.enabled'] === 'false' ? (
          <div className="card card-pad" style={{ maxWidth: 560, margin: '60px auto', textAlign: 'center' }}>
            <h2>Online signup is paused</h2><p className="muted">Please <Link to="/#demo">request a demo</Link> and our team will set up your workspace.</p>
          </div>
        ) : (
          <div className="split" style={{ ['--cols' as string]: 'minmax(0, 1.6fr) minmax(min(300px, 100%), 1fr)', alignItems: 'start' }}>
            <form className="card" onSubmit={submit}>
              <div className="card-pad" style={{ borderBottom: '1px solid var(--border)' }}>
                <h1 style={{ fontSize: 26 }}>Start your {trialDays}-day free trial</h1>
                <p className="muted" style={{ margin: '6px 0 16px' }}>No card required. Your workspace is ready in under a minute.</p>
                <div className="row" style={{ gap: 6 }}>
                  {STEPS.map((s, i) => (
                    <div key={s} className="row" style={{ gap: 6, flex: 1, minWidth: 120 }}>
                      <div style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flex: 'none',
                        background: i <= step ? 'var(--primary)' : 'var(--border)', color: i <= step ? '#fff' : 'var(--muted)' }}>{i < step ? <Check size={14} /> : i + 1}</div>
                      <span className={'small ' + (i === step ? 'bold' : 'muted')}>{s}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card-pad stack" style={{ minHeight: 340 }}>
                {step === 0 && (
                  <>
                    <b>What best describes your organisation?</b>
                    <div className="grid g2">
                      {EDITIONS.map(e => (
                        <button type="button" key={e.code} className="card card-pad row" onClick={() => pickEdition(e.code, e.plan)}
                          style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', outline: f.edition === e.code ? '2px solid var(--primary)' : 'none' }}>
                          <div className="stat-icon">{e.icon}</div>
                          <div style={{ flex: 1 }}><b>{e.label}</b><div className="small muted">{e.text}</div></div>
                          {f.edition === e.code && <CheckCircle2 size={20} color="var(--primary)" />}
                        </button>
                      ))}
                    </div>
                    {enterprise && <div className="alert info">Hospitals and chains get a guided onboarding with data migration. <Link to="/#demo" className="bold">Talk to sales →</Link></div>}
                  </>
                )}

                {step === 1 && (
                  <>
                    <div className="row"><b>Choose a plan</b><span className="spacer" />
                      <div className="seg">{['MONTHLY', 'YEARLY'].map(c => <button type="button" key={c} className={f.billingCycle === c ? 'active' : ''} onClick={() => set({ billingCycle: c })}>
                        {c === 'MONTHLY' ? 'Monthly' : `Yearly · save ${yearlyPct}%`}</button>)}</div></div>
                    <div className="grid g3">
                      {selfServe.map(p => (
                        <button type="button" key={p.code} className="card card-pad stack" onClick={() => set({ plan: p.code })}
                          style={{ gap: 6, textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', outline: f.plan === p.code ? '2px solid var(--primary)' : 'none' }}>
                          <div className="row"><b>{p.name}</b><span className="spacer" />{f.plan === p.code && <CheckCircle2 size={18} color="var(--primary)" />}</div>
                          <div className="small muted">{p.description}</div>
                          <div><span style={{ fontSize: 22, fontWeight: 800 }}>{money(p.price)}</span><span className="small muted"> /{p.unit}/mo</span></div>
                          <ul style={{ margin: 0, paddingLeft: 16 }} className="small">{(p.features ?? '').split('|').filter(Boolean).slice(0, 4).map(x => <li key={x}>{x}</li>)}</ul>
                        </button>
                      ))}
                    </div>
                    <div className="form-grid">
                      <label className="field">Number of {plan?.unit === 'centre' ? 'centres' : 'doctors'}<input type="number" min={1} value={f.seats} onChange={e => set({ seats: Math.max(1, Number(e.target.value)) })} /></label>
                      <label className="field">Coupon code
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <input style={{ flex: 1, textTransform: 'uppercase' }} placeholder="e.g. LAUNCH50" value={couponInput} onChange={e => setCouponInput(e.target.value)} />
                          {f.couponCode ? <button type="button" className="btn secondary" onClick={() => { set({ couponCode: '' }); setCouponInput('') }}><X size={14} /></button>
                            : <button type="button" className="btn secondary" disabled={!couponInput.trim()} onClick={() => set({ couponCode: couponInput.trim().toUpperCase() })}>Apply</button>}
                        </div>
                      </label>
                    </div>
                    {f.couponCode && quote && (
                      <div className={'alert ' + (quote.couponValid ? 'info' : 'bad')}><Tag size={16} />{quote.couponMessage}</div>
                    )}
                  </>
                )}

                {step === 2 && (
                  <>
                    <div className="form-grid">
                      <label className="field full">Organisation name<input autoFocus value={f.organisation} onChange={e => set({ organisation: e.target.value })} placeholder="e.g. Harmony Dental Care" /></label>
                      <label className="field full">Workspace URL
                        <div className="row" style={{ flexWrap: 'nowrap', gap: 0 }}>
                          <input style={{ flex: 1, borderRadius: 'var(--radius) 0 0 var(--radius)' }} value={f.slug ?? ''} placeholder={slug?.slug ?? 'your-clinic'} onChange={e => set({ slug: e.target.value })} />
                          <span className="small muted" style={{ padding: '10px 12px', border: '1px solid var(--border)', borderLeft: 0, borderRadius: '0 var(--radius) var(--radius) 0', background: 'var(--surface-2)' }}>.medflow.app</span>
                        </div>
                        {slug && <span className={'small ' + (slug.available ? '' : 'bold')} style={{ color: slug.available ? 'var(--ok)' : 'var(--bad)', fontWeight: 500 }}>
                          {slug.available ? `✓ ${slug.slug} is available` : `✗ ${slug.slug} is taken — try another`}</span>}
                      </label>
                      <label className="field">City<input value={f.city ?? ''} onChange={e => set({ city: e.target.value })} /></label>
                      <label className="field">Phone<input value={f.phone ?? ''} onChange={e => set({ phone: e.target.value })} /></label>
                    </div>
                    <div>
                      <div className="small bold muted" style={{ marginBottom: 8 }}>Pick a look — you can change it any time</div>
                      <div className="grid g3">
                        {themes.map(t => (
                          <button type="button" key={t.id} onClick={() => set({ themeId: t.id })} className="card"
                            style={{ cursor: 'pointer', font: 'inherit', color: 'inherit', padding: 0, overflow: 'hidden', textAlign: 'left', outline: f.themeId === t.id ? '2px solid var(--primary)' : 'none' }}>
                            <div style={{ display: 'flex', height: 54 }}>
                              <div style={{ width: 34, background: t.sidebar === 'dark' ? '#0b1f1d' : '#fff', borderRight: '1px solid var(--border)' }} />
                              <div style={{ flex: 1, background: t.mode === 'dark' ? '#121c1b' : '#f4f6f8', padding: 8, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                                <span style={{ width: 34, height: 12, borderRadius: t.radius / 2, background: t.primaryColor }} />
                                <span style={{ width: 20, height: 12, borderRadius: t.radius / 2, background: t.accentColor }} />
                              </div>
                            </div>
                            <div style={{ padding: '8px 10px' }}><b className="small">{t.name}</b></div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {step === 3 && (
                  <div className="form-grid">
                    <label className="field full">Your full name<input autoFocus value={f.fullName} onChange={e => set({ fullName: e.target.value })} /></label>
                    <label className="field">Work email<input type="email" autoComplete="email" value={f.email} onChange={e => set({ email: e.target.value })} /></label>
                    <label className="field">Create password<input type="password" autoComplete="new-password" value={f.password} onChange={e => set({ password: e.target.value })} />
                      <span className="small muted" style={{ fontWeight: 400 }}>{f.password.length >= 8 ? '✓ Strong enough' : 'At least 8 characters'}</span></label>
                    <label className="row full small" style={{ alignItems: 'flex-start' }}><input type="checkbox" checked={f.acceptTerms} onChange={e => set({ acceptTerms: e.target.checked })} />
                      <span>I agree to the Terms of Service and Privacy Policy, and confirm I am authorised to create this workspace for {f.organisation || 'my organisation'}.</span></label>
                    {err && <div className="alert bad full">{err}</div>}
                  </div>
                )}
              </div>

              <div className="modal-foot" style={{ borderRadius: '0 0 12px 12px' }}>
                {step > 0 && <button type="button" className="btn secondary" onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Back</button>}
                <span className="spacer" />
                <button className="btn lg" disabled={!canNext || busy}>
                  {busy ? <><Loader2 size={16} className="spin" /> Creating workspace…</> : step < 3 ? <>Continue <ArrowRight size={16} /></> : <>Create my workspace <ArrowRight size={16} /></>}
                </button>
              </div>
            </form>

            <div className="card card-pad stack" style={{ position: 'sticky', top: 20 }}>
              <b>Your plan</b>
              {quote && plan?.selfServe ? (
                <>
                  <div className="row"><span>{quote.planName} · {quote.seats} {quote.unit}{quote.seats > 1 ? 's' : ''}</span><span className="spacer" /><span className="mono">{money(quote.listMonthly)}</span></div>
                  {quote.cycleDiscount > 0 && <div className="row small" style={{ color: 'var(--ok)' }}><span>Yearly discount</span><span className="spacer" /><span className="mono">− {money(quote.cycleDiscount)}</span></div>}
                  {quote.couponValid && <div className="row small" style={{ color: 'var(--ok)' }}><span>Coupon {quote.couponCode}</span><span className="spacer" /><span className="mono">− {money(quote.couponDiscount)}</span></div>}
                  <div className="row bold" style={{ borderTop: '1px solid var(--border)', paddingTop: 8, fontSize: 18 }}><span>After trial</span><span className="spacer" /><span className="mono">{money(quote.firstMonth)}<span className="small muted">/mo</span></span></div>
                  {quote.couponValid && quote.couponMonths && quote.couponMonths > 0 && <div className="small muted">Then {money(quote.listMonthly - quote.cycleDiscount)}/mo after the coupon period ({quote.couponSummary}).</div>}
                  {quote.cycle === 'YEARLY' && <div className="small muted">Billed yearly: {money(quote.billedPerCycle)}</div>}
                  <div className="alert info small"><CheckCircle2 size={16} /> {trialDays} days free — nothing is charged today.</div>
                </>
              ) : <div className="muted small">Choose a plan to see pricing.</div>}
              <ul className="small" style={{ margin: 0, paddingLeft: 18, color: 'var(--muted)' }}>
                <li>Modules for your edition switched on automatically</li>
                <li>Your own website with online booking</li>
                <li>Invite your team after signup</li>
              </ul>
            </div>
          </div>
        )}
      </div>
      <style>{'.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}'}</style>
    </div>
  )
}
