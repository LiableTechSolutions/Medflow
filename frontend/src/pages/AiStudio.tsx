import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Bot, CalendarX2, Copy, PackageSearch, Sparkles, TrendingUp } from 'lucide-react'
import { AiDraft, api, Patient, Row } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, money, PageHead, PatientPicker } from '../app/ui'

function Demand() {
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => { api.ai.inventoryForecast().then(setRows) }, [])
  return (
    <DataTable rows={rows} rowKey={r => String(r.id)} storageKey="ai-demand" exportName="demand_forecast" title={<><PackageSearch size={16} style={{ verticalAlign: -3 }} /> Medicine demand forecast</>}
      columns={[
        { key: 'name', label: 'Item', render: r => <><b>{String(r.name)}</b><div className="small muted">{String(r.sku)}</div></> },
        { key: 'qty', label: 'In stock', type: 'number' },
        { key: 'sold30', label: 'Sold (30d)', type: 'number' },
        { key: 'perDay', label: 'Per day', type: 'number' },
        { key: 'daysCover', label: 'Days of cover', type: 'number', render: r => r.daysCover === null ? <span className="muted">no sales</span> : <>{String(r.daysCover)}</> },
        { key: 'stockoutDate', label: 'Runs out on', type: 'date' },
        { key: 'suggestedOrder', label: 'Order for 30 days', type: 'number', render: r => Number(r.suggestedOrder) > 0 ? <b>{String(r.suggestedOrder)}</b> : <span className="muted">—</span> },
        { key: 'risk', label: 'Stock-out risk', type: 'enum', render: r => <span className={'badge ' + (r.risk === 'HIGH' ? 'bad' : r.risk === 'MEDIUM' ? 'warn' : 'ok')}>{String(r.risk).toLowerCase()}</span> },
      ]} />
  )
}

function Revenue() {
  const [d, setD] = useState<{ series: Row[]; trendPerWeek: number; method: string } | null>(null)
  useEffect(() => { api.ai.revenueForecast().then(setD) }, [])
  if (!d) return null
  const data = d.series.map(s => ({ week: fmtDate(String(s.week)).replace(/ \d{4}$/, ''), actual: s.actual === undefined ? null : Number(s.actual), forecast: s.forecast === undefined ? null : Number(s.forecast) }))
  return (
    <div className="card">
      <div className="card-head"><h3><TrendingUp size={16} style={{ verticalAlign: -3 }} /> Weekly collections & 4-week forecast</h3>
        <span className={'badge ' + (d.trendPerWeek >= 0 ? 'ok' : 'bad')}>{d.trendPerWeek >= 0 ? '+' : ''}{money(d.trendPerWeek)} / week trend</span></div>
      <div style={{ height: 300, padding: '12px 8px' }}>
        <ResponsiveContainer>
          <ComposedChart data={data}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="week" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} width={60} tickFormatter={v => '₹' + (v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v)} />
            <Tooltip formatter={(v: number) => money(v)} />
            <Bar dataKey="actual" name="Actual" fill="var(--primary)" radius={[6, 6, 0, 0]} barSize={26} />
            <Line dataKey="forecast" name="Forecast" stroke="var(--accent)" strokeWidth={3} strokeDasharray="6 4" dot={{ r: 4 }} connectNulls />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="card-pad small muted">{d.method}. Forecasts become more reliable as more weeks of data accumulate.</div>
    </div>
  )
}

function NoShow() {
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => { api.ai.noShowRisk().then(setRows) }, [])
  return (
    <DataTable rows={rows} rowKey={r => String(r.id)} storageKey="ai-noshow" title={<><CalendarX2 size={16} style={{ verticalAlign: -3 }} /> No-show risk — next 7 days</>} emptyText="No upcoming bookings."
      columns={[
        { key: 'appt_date', label: 'Date', type: 'date', render: r => <>{fmtDate(String(r.appt_date))} <b>{String(r.start_time)}</b></> },
        { key: 'full_name', label: 'Patient', render: r => <><b>{String(r.full_name)}</b><div className="small muted">{String(r.phone ?? 'no phone')}</div></> },
        { key: 'doctor', label: 'Doctor', type: 'enum' },
        { key: 'score', label: 'Risk score', type: 'number', render: r => <div className="row" style={{ gap: 8 }}><div style={{ width: 70, height: 6, borderRadius: 99, background: 'var(--border)' }}>
          <div style={{ width: `${r.score}%`, height: 6, borderRadius: 99, background: r.level === 'HIGH' ? 'var(--bad)' : r.level === 'MEDIUM' ? 'var(--warn)' : 'var(--ok)' }} /></div>{String(r.score)}</div> },
        { key: 'level', label: 'Level', type: 'enum', render: r => <span className={'badge ' + (r.level === 'HIGH' ? 'bad' : r.level === 'MEDIUM' ? 'warn' : 'ok')}>{String(r.level).toLowerCase()}</span> },
        { key: 'reasons', label: 'Why', value: r => (r.reasons as string[]).join(', '), render: r => <span className="small muted">{(r.reasons as string[]).join(' · ')}</span> },
      ]} />
  )
}

function Drafting() {
  const { toast, enabled } = useApp()
  const [p, setP] = useState<Patient | null>(null)
  const [purpose, setPurpose] = useState('Diabetes check-up camp this Sunday')
  const [channel, setChannel] = useState('WHATSAPP')
  const [out, setOut] = useState<(AiDraft & { title: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (title: string, fn: () => Promise<AiDraft>) => { setBusy(true); try { setOut({ ...(await fn()), title }) } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) } }
  return (
    <div className="split">
      <div className="stack">
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <b>Patient handover summary</b>
          <PatientPicker value={p} onChange={setP} />
          <button className="btn" disabled={!p || busy} onClick={() => p && run(`Summary · ${p.fullName}`, () => api.ai.patientSummary(p.id))}><Sparkles size={15} /> Summarise patient</button>
        </div>
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <b>Patient message writer</b>
          <input value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="What is the message about?" />
          <div className="seg" style={{ alignSelf: 'flex-start' }}>{['WHATSAPP', 'SMS', 'EMAIL'].map(c => <button key={c} className={channel === c ? 'active' : ''} onClick={() => setChannel(c)}>{c.toLowerCase()}</button>)}</div>
          <button className="btn" disabled={busy} onClick={() => run('Message draft', () => api.ai.draftMessage(purpose, channel))}><Sparkles size={15} /> Write message</button>
        </div>
        <div className="small muted">Discharge summaries are drafted from the IPD admission screen (Discharge → Draft with AI). {enabled('CRM') && 'Use the message writer inside CRM campaigns too.'}</div>
      </div>
      <div className="card">
        <div className="card-head"><h3>{out?.title ?? 'Output'}</h3>{out && <button className="btn ghost sm" onClick={() => navigator.clipboard?.writeText(out.text).then(() => toast('Copied'))}><Copy size={13} /> Copy</button>}</div>
        <div className="card-pad">
          {busy ? <div className="muted">Working…</div> : out ? <>
            <div className="alert info small" style={{ marginBottom: 10 }}><AlertTriangle size={14} /> {out.engine === 'claude' ? 'Written by Claude' : 'Built-in template engine'} · {out.review}</div>
            <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{out.text}</div></> : <div className="muted">Pick a task on the left.</div>}
        </div>
      </div>
    </div>
  )
}

export default function AiStudio() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'demand'
  const [st, setSt] = useState<{ llm: boolean; model: string; engine: string } | null>(null)
  useEffect(() => { api.ai.status().then(setSt) }, [])
  return (
    <>
      <PageHead title="AI Services" sub="Forecasting, risk scoring and AI drafting across the hospital">
        {st && <span className={'badge ' + (st.llm ? 'ok' : 'info')}><Bot size={12} /> {st.engine}</span>}
      </PageHead>
      {st && !st.llm && <div className="alert info" style={{ marginBottom: 16 }}><Bot size={18} /><div>Forecasts and risk scores run on the built-in engine. To enable Claude for clinical and marketing drafting, set the <span className="mono">ANTHROPIC_API_KEY</span> environment variable on the server and restart it.</div></div>}
      <div className="tabs">{[['demand', 'Medicine demand'], ['revenue', 'Revenue forecast'], ['noshow', 'No-show risk'], ['drafting', 'AI drafting']].map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{l}</button>)}</div>
      {tab === 'demand' && <Demand />}
      {tab === 'revenue' && <Revenue />}
      {tab === 'noshow' && <NoShow />}
      {tab === 'drafting' && <Drafting />}
    </>
  )
}
