import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CalendarCheck, ClipboardList, FlaskConical, IndianRupee, Sparkles, UserPlus, Users, Wallet } from 'lucide-react'
import { api, Appointment, Dashboard as D } from '../api'
import { useApp } from '../app/context'
import { money, PageHead, Stat, Status, today } from '../app/ui'
import { PharmacyOverview } from './Pharmacy'
import { LabOverview } from './Lab'

function useGreeting() {
  const { user, t, locale } = useApp()
  const hour = new Date().getHours()
  const greet = hour < 12 ? t('dash.goodMorning') : hour < 17 ? t('dash.goodAfternoon') : t('dash.goodEvening')
  const date = new Date().toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
  return { title: `${greet}, ${user?.fullName ?? ''}`, date }
}

export default function Dashboard() {
  const { viewAs, can, enabled, cfg } = useApp()
  const g = useGreeting()
  if ((viewAs === 'PHARMACIST' || cfg['tenant.edition'] === 'PHARMACY') && enabled('PHM') && can('PHM')) {
    return <><PageHead title={g.title} sub={`${g.date} · Pharmacy`}><Link className="btn" to="/app/pharmacy?tab=pos">New sale</Link></PageHead><PharmacyOverview /></>
  }
  if (viewAs === 'LAB_TECH' && enabled('LAB') && can('LAB')) {
    return <><PageHead title={g.title} sub={`${g.date} · Laboratory`}><Link className="btn" to="/app/lab?tab=worklist">Open worklist</Link></PageHead><LabOverview /></>
  }
  return <ClinicDashboard />
}

/** Onboarding checklist shown right after self-service signup (?welcome=1). */
function Welcome() {
  const [params, setParams] = useSearchParams()
  const { cfg } = useApp()
  if (params.get('welcome') !== '1') return null
  const steps: [string, string, string][] = [
    ['Add your doctors and consultation fees', '/app/settings', 'Settings → Doctors'],
    ['Review your price list', '/app/settings', 'Settings → Services'],
    ['Upload your logo and pick colours', '/app/settings', 'Settings → Branding'],
    ['Invite your team and set their access', '/app/settings', 'Settings → Users / Roles'],
    ['Publish your website with online booking', '/app/website', 'Website & CMS'],
  ]
  return (
    <div className="ai-box" style={{ marginBottom: 20 }}>
      <div className="row"><Sparkles size={18} color="var(--primary)" /><b style={{ fontSize: 16 }}>Welcome to {cfg['brand.name']}! Your workspace is ready.</b><span className="spacer" />
        <button className="btn ghost sm" onClick={() => setParams({})}>Dismiss</button></div>
      <div className="grid g3" style={{ marginTop: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))' }}>
        {steps.map(([title, to, hint], i) => (
          <Link key={title} to={to} className="card card-pad" style={{ color: 'var(--text)' }}>
            <div className="small muted">Step {i + 1}</div><b>{title}</b><div className="small muted">{hint}</div>
          </Link>
        ))}
      </div>
    </div>
  )
}

function ClinicDashboard() {
  const { t, can } = useApp()
  const g = useGreeting()
  const [d, setD] = useState<D | null>(null)
  const [appts, setAppts] = useState<Appointment[]>([])
  useEffect(() => {
    api.dashboard().then(setD)
    if (can('APT')) api.appointments(today()).then(setAppts).catch(() => {})
  }, [])
  if (!d) return null
  const upcoming = appts.filter(a => ['BOOKED', 'CHECKED_IN', 'IN_CONSULT'].includes(a.status)).slice(0, 6)
  const css = getComputedStyle(document.documentElement)
  const primary = css.getPropertyValue('--primary').trim() || '#0f766e'

  return (
    <>
      <Welcome />
      <PageHead title={g.title} sub={`${g.date} · ${t('dash.subtitle')}`}>
        {can('PAT', 'edit') && <Link className="btn secondary" to="/app/patients?new=1"><UserPlus size={16} /> {t('dash.newPatient')}</Link>}
        {can('APT', 'edit') && <Link className="btn" to="/app/appointments?new=1"><CalendarCheck size={16} /> {t('dash.bookAppointment')}</Link>}
      </PageHead>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat icon={<CalendarCheck size={20} />} label={t('dash.apptToday')} value={d.appointmentsToday} sub={`${d.completedToday} completed`} />
        <Stat icon={<IndianRupee size={20} />} label={t('dash.collectedToday')} value={money(d.revenueToday)} sub={`${money(d.outstanding)} outstanding`} tone="#15803d" />
        <Stat icon={<ClipboardList size={20} />} label={t('dash.inQueue')} value={d.queueWaiting} sub="Waiting across counters" tone="#b45309" />
        <Stat icon={<Users size={20} />} label={t('dash.registered')} value={d.patientsTotal} sub={`${d.newPatientsToday} new today`} tone="#1d4ed8" />
      </div>

      <div className="split" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h3>{t('dash.collections7d')}</h3><span className="muted small">{money(d.revenueWeek.reduce((s, x) => s + Number(x.amount), 0))} total</span></div>
          <div style={{ height: 260, padding: '12px 8px 4px' }}>
            <ResponsiveContainer>
              <AreaChart data={d.revenueWeek}>
                <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={primary} stopOpacity={0.3} /><stop offset="1" stopColor={primary} stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} tickFormatter={v => '₹' + (v / 1000).toFixed(0) + 'k'} width={48} />
                <Tooltip formatter={(v: number) => money(v)} contentStyle={{ borderRadius: 10, border: '1px solid var(--border)' }} />
                <Area type="monotone" dataKey="amount" stroke={primary} strokeWidth={2.5} fill="url(#g)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>{t('dash.needsAttention')}</h3></div>
          <div className="card-pad stack" style={{ gap: 10 }}>
            <Link to="/app/lab" className="alert info"><FlaskConical size={18} /><div><b>{d.labPending} lab orders</b> awaiting collection or results</div></Link>
            <Link to="/app/pharmacy" className="alert warn"><AlertTriangle size={18} /><div><b>{d.lowStock} items</b> at or below reorder level</div></Link>
            <Link to="/app/billing" className="alert bad"><Wallet size={18} /><div><b>{money(d.outstanding)}</b> outstanding across invoices</div></Link>
            <div className="ai-box">
              <div className="row bold"><Sparkles size={16} color="var(--primary)" /> Smart insight</div>
              <div className="small" style={{ marginTop: 6 }}>
                {d.byDoctor[0] && d.byDoctor[0].value > 0
                  ? `${d.byDoctor[0].label} has the heaviest load today (${d.byDoctor[0].value} bookings). Consider opening extra slots with other doctors.`
                  : 'Bookings are evenly spread today.'}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="split">
        <div className="card">
          <div className="card-head"><h3>{t('dash.upNext')}</h3><Link to="/app/appointments" className="small bold">View calendar →</Link></div>
          <table className="tbl">
            <tbody>
              {upcoming.map(a => (
                <tr key={a.id}>
                  <td className="mono bold" style={{ width: 70 }}>{a.startTime}</td>
                  <td><Link to={'/app/patients/' + a.patientId} className="bold" style={{ color: 'var(--text)' }}>{a.patientName}</Link><div className="small muted">{a.reason}</div></td>
                  <td><span className="row small"><span className="dot" style={{ background: a.doctorColor }} />{a.doctorName}</span></td>
                  <td className="right"><Status s={a.status} /></td>
                </tr>
              ))}
              {upcoming.length === 0 && <tr><td className="muted">No more appointments today.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card">
          <div className="card-head"><h3>{t('dash.bookingsByDoctor')}</h3></div>
          <div style={{ height: 250, padding: '8px 12px' }}>
            <ResponsiveContainer>
              <BarChart data={d.byDoctor} layout="vertical" margin={{ left: 10 }}>
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis type="category" dataKey="label" width={110} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} />
                <Bar dataKey="value" fill={primary} radius={[0, 6, 6, 0]} barSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </>
  )
}
