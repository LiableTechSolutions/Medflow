import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, Building2, CalendarCheck, Clock, IndianRupee, Inbox, Plus, Users } from 'lucide-react'
import { api, PlatformOverview } from '../../api'
import { fmtDate, money, PageHead, Stat } from '../../app/ui'
import { editionLabel, NewCustomerModal, TenantStatus } from './shared'

export default function Overview() {
  const nav = useNavigate()
  const [d, setD] = useState<PlatformOverview | null>(null)
  const [creating, setCreating] = useState(false)
  useEffect(() => { api.platform.overview().then(setD) }, [])
  if (!d) return null
  const edition = d.mrrByEdition.map(x => ({ ...x, label: editionLabel(x.label) })).sort((a, b) => b.value - a.value)

  return (
    <>
      <PageHead title="Platform overview" sub="Your MedFlow business at a glance">
        <Link className="btn secondary" to="/platform/coupons">{d.activeCoupons} active coupons</Link><Link className="btn secondary" to="/platform/leads"><Inbox size={16} /> {d.newLeads} new leads</Link>
        <button className="btn" onClick={() => setCreating(true)}><Plus size={16} /> New customer</button>
      </PageHead>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat icon={<IndianRupee size={20} />} label="Monthly recurring revenue" value={money(d.mrr)} sub={`${money(d.arr)} ARR · ${money(d.discounts)} in discounts`} tone="#4f46e5" />
        <Stat icon={<Building2 size={20} />} label="Customers" value={d.customers} sub={`${d.active} active · ${d.trial} trial (${money(d.trialPipeline)} pipeline) · ${d.selfSignups} self-signups`} tone="#0891b2" />
        <Stat icon={<Users size={20} />} label="Licensed seats" value={d.seats} sub={`${d.patients} patients managed`} tone="#15803d" />
        <Stat icon={<Activity size={20} />} label="Platform activity (30 days)" value={d.appointments30d} sub={`appointments · ${money(d.gmv30d)} processed`} tone="#b45309" />
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h3>MRR by edition</h3></div>
          <div style={{ height: 240, padding: '8px 12px' }}>
            <ResponsiveContainer>
              <BarChart data={edition} layout="vertical" margin={{ left: 20 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="label" width={150} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <Tooltip formatter={(v: number) => money(v)} cursor={{ fill: 'var(--surface-2)' }} />
                <Bar dataKey="value" fill="var(--primary)" radius={[0, 6, 6, 0]} barSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>New customers per month</h3><span className="small muted">sales-led vs self-signup</span></div>
          <div style={{ height: 240, padding: '12px 8px 4px' }}>
            <ResponsiveContainer>
              <BarChart data={d.signups}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} width={30} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} />
                <Bar dataKey="sales" name="Sales-led" stackId="s" fill="var(--primary)" barSize={28} /><Bar dataKey="self" name="Self-signup" stackId="s" fill="var(--accent)" radius={[6, 6, 0, 0]} barSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      <div className="split">
        <div className="card">
          <div className="card-head"><h3>Recently added customers</h3><Link to="/platform/customers" className="small bold">All customers →</Link></div>
          <table className="tbl">
            <tbody>{d.recent.map(t => (
              <tr key={t.id} className="click" onClick={() => nav('/platform/customers/' + t.id)}>
                <td><b>{t.name}</b><div className="small muted">{t.city} · {editionLabel(t.edition)}</div></td>
                <td className="mono right">{money(t.mrr)}<div className="small muted">/ month</div></td>
                <td className="right"><TenantStatus s={t.status} /></td>
              </tr>))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <div className="card-head"><h3><Clock size={16} style={{ verticalAlign: -3 }} /> Trials ending</h3></div>
          <div className="card-pad stack" style={{ gap: 10 }}>
            {d.trialsEnding.length ? d.trialsEnding.map(t => (
              <Link key={t.id} to={'/platform/customers/' + t.id} className="alert info" style={{ alignItems: 'center' }}>
                <CalendarCheck size={18} /><div style={{ flex: 1 }}><b>{t.name}</b><div className="small">Ends {fmtDate(t.trialEnds)} · {t.seats} seats</div></div>
              </Link>
            )) : <span className="muted">No active trials.</span>}
          </div>
        </div>
      </div>
      {creating && <NewCustomerModal onClose={() => setCreating(false)} onCreated={id => nav('/platform/customers/' + id)} />}
    </>
  )
}
