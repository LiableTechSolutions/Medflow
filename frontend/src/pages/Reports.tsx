import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, Download, FileBarChart, Printer, Search } from 'lucide-react'
import { api, Report, ReportDef } from '../api'
import { useApp } from '../app/context'
import { Empty, money, PageHead, today } from '../app/ui'
import { formatCell, print } from '../app/printDocs'

const RANGES: [string, number][] = [['Today', 0], ['7 days', 6], ['30 days', 29], ['90 days', 89]]
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA')

/** group: show only that report group (e.g. "Pharmacy" inside the Pharmacy section). */
export default function Reports({ group }: { group?: string } = {}) {
  const { t, cfg } = useApp()
  const [defs, setDefs] = useState<ReportDef[]>([])
  const [key, setKey] = useState(group ? '' : 'daily-collections')
  const [from, setFrom] = useState(daysAgo(29))
  const [to, setTo] = useState(today())
  const [r, setR] = useState<Report | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.reports().then(all => {
      const list = group ? all.filter(d => d.group === group) : all
      setDefs(list)
      // The workspace may not offer the default report (e.g. pharmacy edition): open the first one it has.
      setKey(k => list.some(d => d.key === k) ? k : list[0]?.key ?? '')
    })
  }, [group])
  useEffect(() => { if (!key) return; setBusy(true); api.report(key, from, to).then(setR).finally(() => setBusy(false)) }, [key, from, to])

  const groups = [...new Set(defs.map(d => d.group))]
  const rows = useMemo(() => (r?.rows ?? []).filter(row => !q || Object.values(row).some(v => String(v ?? '').toLowerCase().includes(q.toLowerCase()))), [r, q])
  const numeric = r?.columns.filter(c => c.type === 'money' || c.type === 'number') ?? []
  const labelCol = r?.columns.find(c => c.type === 'text' || c.type === 'date')
  const valueCol = numeric[numeric.length - 1]
  const chartData = useMemo(() => {
    if (!r?.chart || !labelCol || !valueCol) return []
    const m = new Map<string, number>()
    rows.forEach(row => { const k = formatCell(row[labelCol.key], labelCol.type); m.set(k, (m.get(k) ?? 0) + Number(row[valueCol.key] ?? 0)) })
    return [...m.entries()].slice(0, 20).map(([label, value]) => ({ label, value }))
  }, [rows, r, labelCol, valueCol])

  const exportCsv = () => {
    if (!r) return
    const lines = [r.columns.map(c => `"${c.label}"`).join(','), ...rows.map(row => r.columns.map(c => `"${String(row[c.key] ?? '').replace(/"/g, '""')}"`).join(','))]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
    a.download = `${r.key}_${from}_${to}.csv`; a.click()
  }

  const exportExcel = async () => {
    if (!r) return
    const XLSX = await import('xlsx')
    const data = [r.columns.map(c => c.label), ...rows.map(row => r.columns.map(c => {
      const v = row[c.key]
      return c.type === 'money' || c.type === 'number' ? Number(v ?? 0) : v == null ? '' : formatCell(v, c.type)
    }))]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), r.name.slice(0, 31))
    XLSX.writeFile(wb, `${r.key}_${from}_${to}.xlsx`)
  }

  return (
    <>
      <PageHead title={group ? group + ' reports' : t('page.reports')} sub={group ? 'Pick a report, set the dates, then view, print / save as PDF, or download' : 'Operational, clinical and financial reports across every module'}>
        <button className="btn secondary" onClick={exportExcel} disabled={!r}><Download size={16} /> Excel</button>
        <button className="btn secondary" onClick={exportCsv} disabled={!r}><Download size={16} /> {t('common.export')} CSV</button>
        <button className="btn" onClick={() => r && print.report(cfg, { ...r, rows })} disabled={!r}><Printer size={16} /> {t('common.print')}</button>
      </PageHead>
      <div className="builder" style={{ ['--cols' as string]: '280px minmax(0, 1fr)' }}>
        <div className="card" style={{ position: 'sticky', top: 76 }}>
          {groups.map(g => (
            <div key={g} style={{ padding: '10px 10px 4px' }}>
              <div className="nav-group" style={{ color: 'var(--muted)', margin: '4px 6px 6px' }}>{g}</div>
              {defs.filter(d => d.group === g).map(d => (
                <button key={d.key} onClick={() => setKey(d.key)} className="nav-link"
                  style={{ width: '100%', border: 0, font: 'inherit', cursor: 'pointer', textAlign: 'left', background: key === d.key ? 'var(--primary-soft)' : 'transparent', color: key === d.key ? 'var(--primary)' : 'var(--text)' }}>
                  <FileBarChart size={16} /><span className="nav-label">{d.name}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="stack">
          <div className="card card-pad">
            <div className="row">
              <div><h3 style={{ fontSize: 18 }}>{r?.name}</h3><div className="small muted">{r?.description}</div></div>
              <span className="spacer" />
              <div className="seg">{RANGES.map(([l, n]) => <button key={l} className={from === daysAgo(n) && to === today() ? 'active' : ''} onClick={() => { setFrom(daysAgo(n)); setTo(today()) }}>{l}</button>)}</div>
              <label className="row small">{t('common.from')} <input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
              <label className="row small">{t('common.to')} <input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
            </div>
          </div>
          {r && numeric.length > 0 && (
            <div className="grid g4">
              <div className="card stat"><div><div className="stat-label">Rows</div><div className="stat-value">{rows.length}</div></div></div>
              {numeric.slice(-3).map(c => (
                <div className="card stat" key={c.key}><div><div className="stat-label">Total {c.label.toLowerCase()}</div>
                  <div className="stat-value">{c.type === 'money' ? money(rows.reduce((s, x) => s + Number(x[c.key] ?? 0), 0)) : rows.reduce((s, x) => s + Number(x[c.key] ?? 0), 0)}</div></div></div>
              ))}
            </div>
          )}
          {chartData.length > 0 && (
            <div className="card">
              <div className="card-head"><h3><BarChart3 size={16} style={{ verticalAlign: -3 }} /> {valueCol?.label} by {labelCol?.label.toLowerCase()}</h3></div>
              <div style={{ height: 260, padding: '12px 8px 4px' }}>
                <ResponsiveContainer>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} interval={0} angle={chartData.length > 6 ? -20 : 0} textAnchor={chartData.length > 6 ? 'end' : 'middle'} height={chartData.length > 6 ? 60 : 30} />
                    <YAxis tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} width={60} tickFormatter={v => valueCol?.type === 'money' ? '₹' + (v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v) : v} />
                    <Tooltip formatter={(v: number) => (valueCol?.type === 'money' ? money(v) : v)} cursor={{ fill: 'var(--surface-2)' }} />
                    <Bar dataKey="value" name={valueCol?.label} fill="var(--primary)" radius={[6, 6, 0, 0]} maxBarSize={44} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <div className="card">
            <div className="card-head">
              <div className="search" style={{ maxWidth: 300 }}><Search size={16} /><input placeholder="Filter rows" value={q} onChange={e => setQ(e.target.value)} /></div>
              {busy && <span className="small muted">Loading…</span>}
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr>{r?.columns.map(c => <th key={c.key} className={c.type === 'money' || c.type === 'number' ? 'right' : ''}>{c.label}</th>)}</tr></thead>
                <tbody>{rows.map((row, i) => (
                  <tr key={i}>{r!.columns.map(c => <td key={c.key} className={(c.type === 'money' || c.type === 'number' ? 'right mono' : '') + (c.type === 'money' ? ' bold' : '')}>{formatCell(row[c.key], c.type)}</td>)}</tr>
                ))}</tbody>
              </table>
              {r && rows.length === 0 && <Empty text="No data for this period." />}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
