import { FormEvent, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CalendarCheck, CheckCircle2, Clock, MapPin, Phone, Star } from 'lucide-react'
import { api, Doctor, Page, Section, FieldMode } from '../api'
import { applyTheme } from '../app/context'
import { initials, today } from '../app/ui'
import { PhoneInput } from '../app/phone'

type Site = { config: Record<string, string>; page: Page; doctors: Doctor[] }

export function SiteSections({ site, sections, preview }: { site: Site; sections: Section[]; preview?: boolean }) {
  const c = site.config
  return (
    <div className="site">
      <div className="site-nav">
        <div className="logo">{(c['brand.name'] ?? 'M')[0]}</div><b style={{ fontSize: 18 }}>{c['brand.name']}</b>
        <div className="links"><a href="#services">Services</a><a href="#doctors">Doctors</a><a href="#book" className="btn">Book now</a></div>
      </div>
      {sections.map((s, i) => <Block key={i} s={s} site={site} preview={preview} />)}
      <div className="site-foot">
        <div><b style={{ color: '#fff' }}>{c['brand.name']}</b><div>{c['brand.tagline']}</div></div>
        <div className="row"><MapPin size={16} />{c['brand.address']}</div>
        <div className="row"><Phone size={16} />{c['brand.phone']}</div>
      </div>
    </div>
  )
}

function Block({ s, site, preview }: { s: Section; site: Site; preview?: boolean }) {
  switch (s.type) {
    case 'hero':
      return (
        <div className="site-hero">
          <div>
            <span className="badge primary">Now accepting online bookings</span>
            <h1 style={{ marginTop: 14 }}>{s.heading}</h1>
            <p>{s.sub}</p>
            <div className="row"><a href="#book" className="btn lg">{s.cta || 'Book appointment'}</a><a href="#services" className="btn lg secondary">Explore services</a></div>
          </div>
          <div className="hero-visual">
            <div className="float" style={{ top: '14%', left: '8%' }}><div className="row"><CalendarCheck size={16} color="var(--primary)" /><b>Appointment confirmed</b></div><div style={{ color: '#64748b' }}>Today, 10:30 · Dr. Iyer</div></div>
            <div className="float" style={{ bottom: '16%', right: '8%' }}><div className="row"><Clock size={16} color="var(--accent)" /><b>Your token: GEN-014</b></div><div style={{ color: '#64748b' }}>2 patients ahead · ~8 min</div></div>
          </div>
        </div>
      )
    case 'stats':
      return <div className="site-stats">{(s.items ?? []).map((x, i) => <div key={i}><b>{x.value}</b>{x.label}</div>)}</div>
    case 'services':
      return (
        <div className="site-section" id="services"><h2>{s.heading}</h2>
          <div className="site-cards">{(s.items ?? []).map((x, i) => <div className="site-card" key={i}><h4>{x.title}</h4><p>{x.text}</p></div>)}</div></div>
      )
    case 'doctors':
      return (
        <div className="site-section" id="doctors" style={{ background: '#f7faf9' }}><h2>{s.heading}</h2>
          <div className="site-cards">{site.doctors.map(d => (
            <div className="site-card" key={d.id}>
              <div className="avatar" style={{ width: 56, height: 56, fontSize: 18, background: d.color, color: '#fff', marginBottom: 12 }}>{initials(d.fullName)}</div>
              <h4>{d.fullName}</h4><div style={{ color: d.color, fontWeight: 600, marginBottom: 6 }}>{d.specialty} · {d.qualification}</div><p>{d.bio}</p>
            </div>))}</div></div>
      )
    case 'testimonials':
      return (
        <div className="site-section"><h2>{s.heading}</h2>
          <div className="site-cards">{(s.items ?? []).map((x, i) => (
            <div className="site-card" key={i}><div className="row" style={{ color: 'var(--accent)', marginBottom: 10 }}>{[1, 2, 3, 4, 5].map(n => <Star key={n} size={16} fill="currentColor" />)}</div>
              <p style={{ fontSize: 16, color: '#0f1b1a' }}>“{x.quote}”</p><div style={{ marginTop: 12, fontWeight: 600 }}>{x.name}</div></div>))}</div></div>
      )
    case 'text':
      return <div className="site-section"><h2>{s.heading}</h2><p style={{ fontSize: 17, color: '#475569', maxWidth: 760, lineHeight: 1.6 }}>{s.sub}</p></div>
    case 'booking':
      return <Booking heading={s.heading} doctors={site.doctors} preview={preview} />
    default:
      return null
  }
}

const BOOKING_LABELS: Record<string, string> = { phone: 'Mobile number', gender: 'Gender', age: 'Age', email: 'Email', reason: 'Reason for visit' }

function Booking({ heading, doctors, preview }: { heading?: string; doctors: Doctor[]; preview?: boolean }) {
  const [doc, setDoc] = useState<number | undefined>(doctors[0]?.id)
  const [date, setDate] = useState(today())
  const [slots, setSlots] = useState<string[]>([])
  const [time, setTime] = useState('')
  const [f, setF] = useState({ name: '', phone: '', gender: '', age: '', email: '', reason: '' })
  // Which fields the clinic asks for (Settings → Patient & booking fields).
  const [rules, setRules] = useState<Record<string, FieldMode>>({ phone: 'OPTIONAL', gender: 'OPTIONAL', age: 'OPTIONAL', email: 'HIDDEN', reason: 'OPTIONAL' })
  const [done, setDone] = useState<string | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { api.publicBookingFields().then(setRules).catch(() => {}) }, [])
  useEffect(() => { if (doc) api.slots(doc, date).then(s => { setSlots(s); setTime('') }).catch(() => {}) }, [doc, date])
  const show = (k: string) => rules[k] && rules[k] !== 'HIDDEN'
  const mark = (k: string) => rules[k] === 'REQUIRED' ? ' *' : ''
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (preview) return setErr('Booking is disabled in the editor preview.')
    const miss = Object.entries(rules).filter(([k, m]) => m === 'REQUIRED' && !String((f as Record<string, string>)[k] ?? '').trim()).map(([k]) => BOOKING_LABELS[k])
    if (!f.name.trim()) miss.unshift('Your name')
    if (!doc || !time) miss.push('a time')
    if (miss.length) return setErr('Please fill in: ' + miss.join(', ') + '.')
    try {
      const r = await api.publicBook({ fullName: f.name, phone: f.phone || undefined, doctorId: doc!, date, time, reason: f.reason || undefined,
        gender: f.gender || undefined, age: f.age === '' ? null : Number(f.age), email: f.email || undefined })
      setDone(`${r.doctor} · ${r.date} at ${r.time}`)
    } catch (ex) { setErr((ex as Error).message) }
  }
  return (
    <div className="site-section" id="book" style={{ background: 'linear-gradient(135deg, color-mix(in srgb, var(--primary) 8%, #fff), #fff)' }}>
      <h2>{heading}</h2>
      {done ? (
        <div className="site-card row" style={{ maxWidth: 560 }}><CheckCircle2 size={28} color="var(--primary)" /><div><b>You're booked!</b>
          <div style={{ color: '#64748b' }}>{done}.{f.phone ? " We'll send a reminder to your phone." : ' Please arrive 10 minutes early.'}</div></div></div>
      ) : (
        <form className="site-card" onSubmit={submit} style={{ maxWidth: 760 }}>
          <div className="form-grid">
            <label className="field">Your name *<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
            {show('phone') && <label className="field">Mobile number{mark('phone')}<PhoneInput value={f.phone} onChange={v => setF({ ...f, phone: v })} /></label>}
            {show('gender') && <label className="field">Gender{mark('gender')}<select value={f.gender} onChange={e => setF({ ...f, gender: e.target.value })}>
              <option value="">Prefer not to say</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option></select></label>}
            {show('age') && <label className="field">Age{mark('age')}<input type="number" min={0} max={130} value={f.age} onChange={e => setF({ ...f, age: e.target.value })} /></label>}
            {show('email') && <label className="field">Email{mark('email')}<input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></label>}
            <label className="field">Doctor<select value={doc} onChange={e => setDoc(Number(e.target.value))}>{doctors.map(d => <option key={d.id} value={d.id}>{d.fullName} — {d.specialty}</option>)}</select></label>
            <label className="field">Date<input type="date" min={today()} value={date} onChange={e => setDate(e.target.value)} /></label>
            {show('reason') && <label className="field full">Reason for visit{mark('reason')}<input placeholder="e.g. Fever, follow-up" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></label>}
          </div>
          <div style={{ margin: '14px 0 8px', fontWeight: 600, color: '#64748b', fontSize: 13 }}>Pick a time</div>
          <div className="row" style={{ gap: 6 }}>{slots.slice(0, 24).map(s => <button type="button" key={s} className={'btn sm ' + (time === s ? '' : 'secondary')} onClick={() => setTime(s)}>{s}</button>)}</div>
          {err && <div className="alert bad" style={{ marginTop: 12 }}>{err}</div>}
          <button className="btn lg" style={{ marginTop: 16 }}>Confirm appointment</button>
        </form>
      )}
    </div>
  )
}

export default function PublicSite() {
  const slug = useParams().slug ?? 'home'
  const [site, setSite] = useState<Site | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    api.publicSite(slug).then(s => { setSite(s); applyTheme({ ...s.config, 'theme.mode': 'light' }); document.title = s.page.title }).catch(e => setErr((e as Error).message))
  }, [slug])
  if (err) return <div className="empty" style={{ paddingTop: 120 }}><h2>Page not found</h2><p>{err}</p></div>
  if (!site) return null
  return <SiteSections site={site} sections={site.page.sections ?? []} />
}
