import { FormEvent, ReactNode, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, BarChart3, Bed, Bot, Building, Building2, CalendarDays, Check, CheckCircle2, ClipboardList, Cloud,
  FileLock2, FlaskConical, Globe, HeartHandshake, Hospital, KeyRound, Layers, Minus, Palette, Pill, PlayCircle, Receipt,
  ScrollText, ServerCog, ShieldCheck, Sparkles, Stethoscope, Store, ToggleRight, UserCog, Users, Zap,
} from 'lucide-react'
import { api, Plan } from '../api'
import './landing.css'

type Mod = { icon: ReactNode; name: string; text: string; color: string; soon?: boolean }
const MODULES: Mod[] = [
  { icon: <CalendarDays size={22} />, name: 'Appointments', text: 'Multi-doctor calendar, online booking, reminders and no-show rules.', color: '#0f766e' },
  { icon: <ClipboardList size={22} />, name: 'Queue & tokens', text: 'Smart tokens, priority lanes, TV boards and live ETA for patients.', color: '#b45309' },
  { icon: <Users size={22} />, name: 'Patient 360°', text: 'One record across visits, labs, pharmacy and billing.', color: '#1d4ed8' },
  { icon: <Stethoscope size={22} />, name: 'OPD / EMR', text: 'Specialty templates, vitals, e-prescription and sign-off.', color: '#7c3aed' },
  { icon: <Receipt size={22} />, name: 'Billing & RCM', text: 'Packages, discounts, GST, split payments and insurance.', color: '#15803d' },
  { icon: <Pill size={22} />, name: 'Pharmacy', text: 'Batch and expiry tracking, reorder alerts, dispensing.', color: '#be123c' },
  { icon: <FlaskConical size={22} />, name: 'Laboratory (LIS)', text: 'Sample-to-report workflow with automatic range flags.', color: '#0891b2' },
  { icon: <Globe size={22} />, name: 'Website & CMS', text: 'Drag-and-drop pages and campaigns wired to bookings.', color: '#c2410c' },
  { icon: <BarChart3 size={22} />, name: 'Reports & BI', text: 'Role dashboards, collections and doctor performance.', color: '#334155' },
  { icon: <Bot size={22} />, name: 'AI copilot', text: 'Patient summaries, Rx safety checks, content drafts.', color: '#0f766e' },
  { icon: <Bed size={22} />, name: 'IPD / ADT', text: 'Admissions, beds, nursing charts and discharge.', color: '#6d28d9', soon: true },
  { icon: <HeartHandshake size={22} />, name: 'Patient CRM', text: 'Campaigns, WhatsApp reminders, feedback, loyalty.', color: '#db2777', soon: true },
]

const SEGMENTS: { key: string; icon: ReactNode; label: string; title: string; text: string; points: string[]; mods: string[] }[] = [
  {
    key: 'solo', icon: <Stethoscope size={16} />, label: 'Solo doctor', title: 'Run your practice from one screen',
    text: 'Go live in an afternoon. Appointments, queue, notes, prescriptions, billing and your own website — without IT.',
    points: ['Book, check in and consult in under 3 clicks', 'Branded website with online booking included', 'WhatsApp-ready prescriptions and invoices'],
    mods: ['Appointments', 'Queue & tokens', 'OPD / EMR', 'Billing & RCM', 'Website & CMS'],
  },
  {
    key: 'clinic', icon: <Building size={16} />, label: 'Multi-specialty clinic', title: 'Every doctor, room and counter in sync',
    text: 'Specialty-specific templates, shared patient records and an in-house lab and pharmacy that bill to the same invoice.',
    points: ['Per-doctor calendars, fees and revenue share', 'Lab and pharmacy orders straight from the consult', 'Owner dashboard across all specialties'],
    mods: ['Appointments', 'OPD / EMR', 'Laboratory (LIS)', 'Pharmacy', 'Reports & BI'],
  },
  {
    key: 'hospital', icon: <Hospital size={16} />, label: 'Hospital & chains', title: 'Enterprise control without enterprise drag',
    text: 'Central masters with branch overrides, role-based access and consolidated reporting across every facility.',
    points: ['Group > entity > branch hierarchy', 'Insurance, TPA and package billing', 'Audit trail on every record'],
    mods: ['IPD / ADT', 'Billing & RCM', 'Pharmacy', 'Laboratory (LIS)', 'Reports & BI'],
  },
  {
    key: 'lab', icon: <FlaskConical size={16} />, label: 'Diagnostic labs', title: 'From home collection to verified report',
    text: 'Barcode-ready samples, worklists, reference ranges and reports delivered to patients and referring doctors.',
    points: ['Automatic HIGH / LOW flagging', 'Collection-centre and B2B ready', 'Package landing pages that book tests'],
    mods: ['Laboratory (LIS)', 'Queue & tokens', 'Billing & RCM', 'Website & CMS'],
  },
  {
    key: 'pharmacy', icon: <Store size={16} />, label: 'Pharmacies', title: 'Stock you can trust, counters that move',
    text: 'Batch and expiry control, reorder alerts and e-prescription intake from linked clinics.',
    points: ['Expiry and low-stock alerts', 'Fast dispensing and returns', 'Multi-store ready'],
    mods: ['Pharmacy', 'Billing & RCM', 'Reports & BI'],
  },
]

type Cell = boolean | string
const COMPARE: [string, Cell, Cell, Cell, Cell][] = [
  ['Works for a solo doctor and a hospital chain', true, 'Clinic only', 'Hospital only', false],
  ['Pay only for modules you use', true, false, false, 'Partly'],
  ['No-code forms, workflows and branding', true, false, 'Via vendor', 'Partly'],
  ['Built-in website, landing pages and booking', true, 'Basic', false, false],
  ['Live queue with TV board and patient ETA', true, 'Add-on', 'Add-on', false],
  ['Native clinical depth (EMR, lab, pharmacy)', true, 'Partly', true, false],
  ['AI summaries and prescription safety checks', true, false, 'Partly', false],
  ['Go-live time', 'Hours to weeks', 'Days', 'Months', 'Weeks + build'],
  ['White-label / resell under your brand', true, false, false, 'Partly'],
]

const PLANS = [
  { name: 'Solo', for: 'Single doctor practice', monthly: 1499, unit: '/doctor/mo', features: ['Appointments & queue', 'OPD / EMR & e-prescription', 'Billing & payments', 'Clinic website & booking', 'Email support'] },
  { name: 'Clinic', for: 'Multi-specialty clinics up to 25 doctors', monthly: 999, unit: '/doctor/mo', pop: true, features: ['Everything in Solo', 'Lab & pharmacy modules', 'Reports & owner dashboard', 'Custom branding & themes', 'AI copilot (fair use)', 'Priority support'] },
  { name: 'Diagnostics', for: 'Labs and collection centres', monthly: 4999, unit: '/centre/mo', features: ['LIS & sample tracking', 'Queue & home collection', 'Package landing pages', 'Billing & B2B accounts', 'Report delivery'] },
  { name: 'Enterprise', for: 'Hospitals, chains and resellers', monthly: 0, unit: '', features: ['All modules incl. IPD', 'Multi-branch governance', 'SSO, audit & data residency', 'White-label & reseller console', 'Dedicated success manager', 'On-prem or private cloud'] },
]

const FAQ = [
  ['Can we start with one module and add more later?', 'Yes. Every module can be switched on or off at any time from the Modules screen. Data is shared from day one, so a module you add later already knows your patients.'],
  ['Can we put our own brand on it?', 'Colors, fonts, logo, app name, domain, email sender and the public website are all configurable without code. Enterprise and partner plans include full white-label and a reseller console.'],
  ['Is patient data secure?', 'Sessions are token-based, records are tenant-isolated, and every change is auditable. The platform is designed for HIPAA, GDPR and India DPDP requirements, with encryption in transit and at rest in production deployments.'],
  ['Do you support ABDM and FHIR?', 'The API layer is designed around HL7 FHIR R4 resources, and ABDM integration is on the roadmap for the hospital edition.'],
  ['Can we host it ourselves?', 'Yes. The same build runs as multi-tenant SaaS, a dedicated cloud instance, or on-premise with PostgreSQL.'],
  ['Is there a mobile app?', 'The web app is responsive and works on tablets and phones today. Native apps use the same APIs and are on the roadmap.'],
]

const THEMES = [['#0f766e', '#f59e0b', '#0b1f1d'], ['#1d4ed8', '#06b6d4', '#0b1530'], ['#6d28d9', '#ec4899', '#1a1030'], ['#be123c', '#f97316', '#2a0c14']]

function Yes({ v }: { v: Cell }) {
  if (v === true) return <CheckCircle2 size={20} className="lp-yes" />
  if (v === false) return <Minus size={20} className="lp-no" />
  return <span className="lp-part">{v}</span>
}

function ProductMock({ theme }: { theme: string[] }) {
  const style = { '--m-primary': theme[0], '--m-accent': theme[1], '--m-side': theme[2] } as React.CSSProperties
  return (
    <div className="lp-mock" style={style}>
      <div className="lp-mock-bar"><i /><i /><i /><span>app.medflow.health/dashboard</span></div>
      <div className="lp-mock-body">
        <div className="lp-mock-side">
          <div style={{ fontWeight: 800, color: '#fff', marginBottom: 12 }}>MedFlow</div>
          {['Dashboard', 'Appointments', 'Queue', 'Patients', 'OPD / EMR', 'Laboratory', 'Pharmacy', 'Billing', 'Website'].map((l, i) =>
            <div key={l} className={i === 0 ? 'on' : ''}>{l}</div>)}
        </div>
        <div className="lp-mock-main">
          <div style={{ fontWeight: 700, fontSize: 18, color: '#0b1716', marginBottom: 12 }}>Good morning, Dr. Iyer</div>
          <div className="lp-kpis">
            {[['Appointments today', '42'], ['Collected today', '₹38,450'], ['In queue now', '7'], ['Lab reports ready', '18']].map(([a, b]) =>
              <div className="lp-kpi" key={a}><small>{a}</small><b>{b}</b></div>)}
          </div>
          <div className="lp-mock-row">
            <div className="lp-panel"><b>Collections — last 7 days</b>
              <div className="lp-bars">{[45, 62, 38, 80, 58, 92, 70].map((h, i) => <div key={i} style={{ height: h + '%' }} />)}</div></div>
            <div className="lp-panel"><b>Live queue</b>
              {[['GEN-014', 'Ananya D.', 'Now'], ['GEN-015', 'Rohit K.', '4 min'], ['LAB-006', 'Fatima S.', '6 min'], ['GEN-016', 'Kabir M.', '9 min']].map(([t, n, e]) =>
                <div className="lp-qrow" key={t}><b>{t}</b><span>{n}</span><span className="lp-pill">{e}</span></div>)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function DemoForm() {
  const [f, setF] = useState({ fullName: '', email: '', phone: '', organisation: '', segment: 'Multi-specialty clinic', size: '2-10 doctors', message: '' })
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (!f.fullName.trim() || !f.email.includes('@')) return setErr('Please enter your name and a valid work email.')
    setBusy(true)
    try { await api.requestDemo(f); setDone(true) } catch (ex) { setErr((ex as Error).message) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit}>
      {done ? (
        <div className="lp-done"><CheckCircle2 size={44} color="var(--lp-primary)" /><h3 style={{ marginTop: 12 }}>Thanks, {f.fullName.split(' ')[0]}!</h3>
          <p style={{ color: 'var(--lp-muted)' }}>Our team will contact you within one business day to schedule your demo.</p></div>
      ) : <>
        <label>Full name<input value={f.fullName} onChange={set('fullName')} /></label>
        <label>Work email<input type="email" value={f.email} onChange={set('email')} /></label>
        <label>Phone<input value={f.phone} onChange={set('phone')} /></label>
        <label>Organisation<input value={f.organisation} onChange={set('organisation')} /></label>
        <label>You are a<select value={f.segment} onChange={set('segment')}>{SEGMENTS.map(s => <option key={s.key}>{s.label}</option>)}</select></label>
        <label>Size<select value={f.size} onChange={set('size')}>{['1 doctor', '2-10 doctors', '11-50 doctors', '50+ / multi-branch'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="full">What would you like to see?<textarea rows={3} value={f.message} onChange={set('message')} /></label>
        {err && <div className="err">{err}</div>}
        <button className="lp-btn full" style={{ gridColumn: '1 / -1', justifyContent: 'center' }} disabled={busy}>{busy ? 'Sending…' : 'Request my demo'} <ArrowRight size={18} /></button>
      </>}
    </form>
  )
}

export default function Landing() {
  const [seg, setSeg] = useState(SEGMENTS[1].key)
  const [theme, setTheme] = useState(THEMES[0])
  const [yearly, setYearly] = useState(true)
  const [brand, setBrand] = useState<Record<string, string>>({})
  const [livePlans, setLivePlans] = useState<Plan[] | null>(null)
  useEffect(() => {
    api.signupOptions().then(o => { setBrand(o.settings); setLivePlans(o.plans) }).catch(() => {})
  }, [])
  const productName = brand['platform.name'] ?? 'MedFlow'
  useEffect(() => { document.title = `${productName} — ${brand['platform.tagline'] ?? 'the unified healthcare operating system'}` }, [brand])
  const s = SEGMENTS.find(x => x.key === seg)!
  const yearlyPct = Number(brand['billing.yearlyDiscountPct'] ?? 20)
  const price = (m: number) => '₹' + Math.round(yearly ? m * (1 - yearlyPct / 100) : m).toLocaleString('en-IN')
  const plans = livePlans
    ? livePlans.map(p => ({ code: p.code, name: p.name, for: p.description, monthly: p.price ?? 0, unit: p.price ? `/${p.unit}/mo` : '', pop: p.code === 'CLINIC', selfServe: p.selfServe, features: (p.features ?? '').split('|').filter(Boolean) }))
    : PLANS.map(p => ({ ...p, code: p.name.toUpperCase(), selfServe: p.monthly > 0 }))
  const lpStyle = { ...(brand['landing.primary'] ? { '--lp-primary': brand['landing.primary'], '--lp-primary-2': `color-mix(in srgb, ${brand['landing.primary']} 60%, #fff)` } : {}),
    ...(brand['landing.accent'] ? { '--lp-accent': brand['landing.accent'] } : {}) } as React.CSSProperties

  return (
    <div className="lp" style={lpStyle}>
      <nav className="lp-nav"><div className="lp-wrap">
        <a href="#top" className="lp-logo"><i>{productName[0]}</i>{productName}</a>
        <div className="lp-links"><a href="#solutions">Solutions</a><a href="#modules">Modules</a><a href="#ai">AI</a><a href="#compare">Compare</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a></div>
        <div className="lp-nav-cta"><Link to="/login" className="lp-btn ghost">Sign in</Link>{brand['signup.enabled'] !== 'false' ? <Link to="/signup" className="lp-btn">Start free trial</Link> : <a href="#demo" className="lp-btn">Book a demo</a>}</div>
      </div></nav>

      <header className="lp-hero" id="top"><div className="lp-wrap lp-hero-grid">
        <div><span className="lp-eyebrow"><Sparkles size={14} /> The unified healthcare operating system</span></div>
        {brand['landing.heroTitle']
          ? <h1>{brand['landing.heroTitle']}</h1>
          : <h1>One platform for every <em>clinic, hospital, lab</em> and pharmacy.</h1>}
        <p className="lead">{brand['landing.heroSub'] ?? 'Start with the modules you need, add the rest as you grow, and run it under your own brand. Appointments to discharge, lab to pharmacy — one patient record, zero integrations.'}</p>
        <div className="lp-hero-cta">
          {brand['signup.enabled'] !== 'false' && <Link to="/signup" className="lp-btn">Start {brand['signup.trialDays'] ?? 14}-day free trial <ArrowRight size={18} /></Link>}
          <a href="#demo" className={brand['signup.enabled'] !== 'false' ? 'lp-btn ghost' : 'lp-btn'}>Book a free demo</a>
          <Link to="/login" className="lp-btn ghost"><PlayCircle size={18} /> Try the live product</Link></div>
        <div className="lp-hero-note"><span><Check size={16} /> Live in a day for clinics</span><span><Check size={16} /> No setup fee on Solo &amp; Clinic</span><span><Check size={16} /> Cloud or on-premise</span></div>
        <ProductMock theme={theme} />
        <div className="lp-swatches"><Palette size={16} /> Make it yours:
          {THEMES.map(t => <button key={t[0]} aria-label={'Theme ' + t[0]} className={theme === t ? 'on' : ''} style={{ background: t[0] }} onClick={() => setTheme(t)} />)}</div>
      </div></header>

      <section className="lp-trust"><div className="lp-wrap lp-trust-grid">
        {[['13', 'plug-and-play modules'], ['5', 'industry editions'], ['1', 'shared patient record'], ['<1 day', 'clinic go-live target'], ['FHIR', 'ready API design']].map(([a, b]) =>
          <div key={b}><b>{a}</b><span>{b}</span></div>)}
      </div></section>

      <section className="lp-section soft" id="solutions"><div className="lp-wrap">
        <div className="lp-head"><span className="lp-eyebrow"><Layers size={14} /> Industry editions</span><h2>Built for how your organisation actually works</h2>
          <p>Same platform, pre-configured for your care setting — like an industry ERP, but made for healthcare from the ground up.</p></div>
        <div className="lp-tabs">{SEGMENTS.map(x => <button key={x.key} className={seg === x.key ? 'on' : ''} onClick={() => setSeg(x.key)}>{x.icon}{x.label}</button>)}</div>
        <div className="lp-seg">
          <div><h3>{s.title}</h3><p>{s.text}</p><ul className="lp-checks">{s.points.map(p => <li key={p}><CheckCircle2 size={18} />{p}</li>)}</ul>
            <a href="#demo" className="lp-btn" style={{ marginTop: 28 }}>See the {s.label.toLowerCase()} edition <ArrowRight size={18} /></a></div>
          <div className="lp-seg-art">{s.mods.map(m => { const mod = MODULES.find(x => x.name === m)!; return <div className="lp-chip-mod" key={m}><i style={{ color: mod.color }}>{mod.icon}</i>{m}<span>Included</span></div> })}</div>
        </div>
      </div></section>

      <section className="lp-section" id="modules"><div className="lp-wrap">
        <div className="lp-head"><span className="lp-eyebrow"><ToggleRight size={14} /> Modular by design</span><h2>Switch on exactly what you need</h2>
          <p>Every module shares the same patient, billing and identity layer. Turn one on and it just works with the rest.</p></div>
        <div className="lp-mods">{MODULES.map(m => (
          <div className="lp-mod" key={m.name}><i style={{ background: `color-mix(in srgb, ${m.color} 12%, #fff)`, color: m.color }}>{m.icon}</i><h4>{m.name}</h4><p>{m.text}</p>{m.soon && <em>Coming soon</em>}</div>
        ))}</div>
      </div></section>

      <section className="lp-section soft" id="ai"><div className="lp-wrap">
        <div className="lp-split">
          <div><span className="lp-eyebrow"><Bot size={14} /> AI that assists, clinicians decide</span><h3>A copilot in every consultation</h3>
            <p>One-click patient summaries pull history, medication, allergies and abnormal labs. Prescriptions are checked against allergies and duplicate drug classes as you type.</p>
            <ul className="lp-checks"><li><CheckCircle2 size={18} />Longitudinal patient summary in seconds</li><li><CheckCircle2 size={18} />Allergy and duplicate-therapy alerts</li><li><CheckCircle2 size={18} />Voice dictation and diagnosis templates</li><li><CheckCircle2 size={18} />AI-drafted website and campaign copy</li></ul></div>
          <div className="lp-visual"><div className="glow" />
            <div className="lp-ai-card"><div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}><Sparkles size={16} /><b>Patient summary</b></div>
              Ananya Desai, 36 y, F, B+.<br />Last visit: acute viral URTI with Dr. Iyer.<br />Current meds: Paracetamol 650 mg, Levocetirizine 5 mg.</div>
            <div className="lp-ai-card warn"><b>Allergy alert</b><br />Patient is allergic to penicillin — check Amoxicillin 500 mg.</div>
            <div className="lp-ai-card"><b>Abnormal labs</b><br />Total cholesterol 232 mg/dL (HIGH)</div>
          </div>
        </div>
        <div className="lp-split">
          <div className="lp-visual"><div className="glow" style={{ background: 'var(--lp-accent)' }} />
            <div className="lp-cfg">
              {[['Appointments', true], ['Queue & tokens', true], ['OPD / EMR', true], ['Laboratory', true], ['IPD / ADT', false], ['Patient CRM', false]].map(([n, on]) =>
                <div className="lp-cfg-row" key={n as string}><Zap size={16} />{n}<div className={'lp-toggle' + (on ? '' : ' off')} /></div>)}
            </div>
          </div>
          <div><span className="lp-eyebrow"><Palette size={14} /> No-code configuration</span><h3>Your brand. Your workflow. No developers.</h3>
            <p>Change colors, fonts and logo with live preview. Toggle modules, edit price lists, add doctors and publish landing pages — all from Settings.</p>
            <ul className="lp-checks"><li><CheckCircle2 size={18} />White-label: your name, domain and colors</li><li><CheckCircle2 size={18} />Website builder with booking that hits the calendar</li><li><CheckCircle2 size={18} />Edition presets for clinics, labs, pharmacies, hospitals</li><li><CheckCircle2 size={18} />Resell to your own customers with a partner console</li></ul></div>
        </div>
      </div></section>

      <section className="lp-section"><div className="lp-wrap">
        <div className="lp-head"><h2>Live in three steps</h2></div>
        <div className="lp-steps">
          <div className="lp-step"><b>1</b><h4>Pick your edition</h4><p>Choose Solo, Clinic, Diagnostics, Pharmacy or Hospital. Modules and roles are pre-configured.</p></div>
          <div className="lp-step"><b>2</b><h4>Brand and configure</h4><p>Upload your logo, set colors, add doctors and prices. Publish your website in minutes.</p></div>
          <div className="lp-step"><b>3</b><h4>Start seeing patients</h4><p>Book, check in, consult, bill. Add lab, pharmacy or IPD whenever you are ready.</p></div>
        </div>
      </div></section>

      <section className="lp-section soft" id="compare"><div className="lp-wrap">
        <div className="lp-head"><span className="lp-eyebrow">Why MedFlow</span><h2>Everything the alternatives make you choose between</h2>
          <p>Compared with the typical tools healthcare organisations use today.</p></div>
        <div className="lp-compare-wrap"><table className="lp-compare">
          <thead><tr><th /><th className="us">MedFlow</th><th>Clinic apps</th><th>Legacy hospital HIS</th><th>Generic ERP + add-ons</th></tr></thead>
          <tbody>{COMPARE.map(([label, ...cells]) => (
            <tr key={label}><td>{label}</td>{cells.map((c, i) => <td key={i} className={i === 0 ? 'us' : ''}><Yes v={c} /></td>)}</tr>
          ))}</tbody>
        </table></div>
      </div></section>

      <section className="lp-section" id="pricing"><div className="lp-wrap">
        <div className="lp-head"><span className="lp-eyebrow">Pricing</span><h2>Simple plans that grow with you</h2><p>Start small, scale to a hospital chain on the same platform.</p>
          <div className="lp-billing-toggle"><button className={!yearly ? 'on' : ''} onClick={() => setYearly(false)}>Monthly</button><button className={yearly ? 'on' : ''} onClick={() => setYearly(true)}>Yearly · save {yearlyPct}%</button></div></div>
        <div className="lp-prices">{plans.map(p => (
          <div className={'lp-price' + (p.pop ? ' pop' : '')} key={p.name}>
            <h4>{p.name}</h4><div className="for">{p.for}</div>
            <div className="amt">{p.monthly ? price(p.monthly) : 'Custom'}{p.monthly ? <small> {p.unit}</small> : null}</div>
            <ul>{p.features.map(f => <li key={f}><Check size={16} />{f}</li>)}</ul>
            {p.selfServe && brand['signup.enabled'] !== 'false'
              ? <Link to={`/signup?plan=${p.code}`} className={'lp-btn' + (p.pop ? '' : ' ghost')}>Start free trial</Link>
              : <a href="#demo" className={'lp-btn' + (p.pop ? '' : ' ghost')}>Talk to sales</a>}
          </div>
        ))}</div>
        <p style={{ textAlign: 'center', color: 'var(--lp-muted)', fontSize: 14, marginTop: 20 }}>Prices exclude GST. Indicative pricing — final plans are confirmed during onboarding.</p>
      </div></section>

      <section className="lp-section lp-dark"><div className="lp-wrap">
        <div className="lp-head"><span className="lp-eyebrow" style={{ background: 'rgba(255,255,255,.08)', color: '#5eead4', borderColor: 'rgba(255,255,255,.15)' }}><ShieldCheck size={14} /> Enterprise grade</span>
          <h2>Security and compliance built in, not bolted on</h2><p>Designed for regulated healthcare from the first line of code.</p></div>
        <div className="lp-sec">
          <div><FileLock2 size={22} color="#5eead4" /><h4>Encryption everywhere</h4><p>TLS in transit, encrypted storage at rest and hashed credentials.</p></div>
          <div><ScrollText size={22} color="#5eead4" /><h4>Complete audit trail</h4><p>Who changed what, when and why — on every clinical and financial record.</p></div>
          <div><KeyRound size={22} color="#5eead4" /><h4>Role-based access</h4><p>Admin, doctor, nurse, front desk and custom roles per branch.</p></div>
          <div><Building2 size={22} color="#5eead4" /><h4>Tenant isolation</h4><p>Every organisation's data is isolated, with dedicated databases on request.</p></div>
          <div><Cloud size={22} color="#5eead4" /><h4>Deploy your way</h4><p>Multi-tenant SaaS, private cloud or on-premise from the same build.</p></div>
          <div><ServerCog size={22} color="#5eead4" /><h4>Open standards</h4><p>REST and FHIR-ready APIs, bulk export — no data lock-in.</p></div>
        </div>
        <div className="lp-badges">{['HIPAA-ready', 'GDPR-ready', 'India DPDP Act', 'ABDM roadmap', 'HL7 FHIR R4', 'ISO 27001 target'].map(b => <span key={b}>{b}</span>)}</div>
      </div></section>

      <section className="lp-section" id="faq"><div className="lp-wrap">
        <div className="lp-head"><h2>Frequently asked questions</h2></div>
        <div className="lp-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </div></section>

      <section className="lp-section" id="demo" style={{ paddingTop: 0 }}><div className="lp-wrap">
        <div className="lp-demo">
          <div><h2>See MedFlow running your workflow</h2>
            <p style={{ fontSize: 18, opacity: .9 }}>A 30-minute walkthrough tailored to your setting — clinic, lab, pharmacy or hospital.</p>
            <ul className="lp-checks" style={{ color: '#fff' }}>{['Personalised to your specialties and size', 'Migration plan for your existing data', 'Pricing for your exact module mix'].map(x => <li key={x}><CheckCircle2 size={18} color="#5eead4" />{x}</li>)}</ul>
            <Link to="/login" className="lp-btn light" style={{ marginTop: 24 }}><UserCog size={18} /> Or explore the live product now</Link></div>
          <DemoForm />
        </div>
      </div></section>

      <footer className="lp-foot"><div className="lp-wrap">
        <div className="lp-foot-grid">
          <div><div className="lp-logo" style={{ color: '#fff', marginBottom: 12 }}><i>M</i>MedFlow</div><p>The unified, modular healthcare operating system for clinics, hospitals, labs and pharmacies.</p></div>
          <div><h5>Product</h5><a href="#modules">Modules</a><a href="#ai">AI copilot</a><a href="#pricing">Pricing</a><Link to="/login">Sign in</Link></div>
          <div><h5>Solutions</h5>{SEGMENTS.map(x => <a key={x.key} href="#solutions" onClick={() => setSeg(x.key)}>{x.label}</a>)}</div>
          <div><h5>Explore</h5><Link to="/site">Sample clinic website</Link><Link to="/display/queue">Queue TV board</Link><a href="#compare">Compare</a></div>
          <div><h5>Company</h5><a href="#demo">Contact sales</a><a href="#demo">Partners & resellers</a><a href="#faq">Security</a></div>
        </div>
        <div className="lp-foot-bottom"><span>© {new Date().getFullYear()} MedFlow. All rights reserved.</span><span>Privacy · Terms · Status</span></div>
      </div></footer>
    </div>
  )
}
