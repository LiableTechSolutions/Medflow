import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CalendarClock, ClipboardList, Download, IndianRupee, Package, Printer, RotateCcw, ShoppingCart } from 'lucide-react'
import { DataTable } from '../app/DataTable'
import { PharmacyOrders } from './PharmacyOps'
import PharmacyBilling from './pharmacy/PharmacyBilling'
import Medicines from './pharmacy/Medicines'
import Purchases from './pharmacy/Purchases'
import SuppliersDues from './pharmacy/SuppliersDues'
import Returns from './pharmacy/Returns'
import Customers from './pharmacy/Customers'
import StockCount from './pharmacy/StockCount'
import { api, Patient, Row, RxCandidate, Sale, StockItem, StockTxn } from '../api'
import Reports from './Reports'
import { useApp } from '../app/context'
import { Empty, fmtDate, fmtTime, Modal, money, PageHead, PatientPicker, Stat, today } from '../app/ui'
import { print } from '../app/printDocs'

const soon = (d?: string) => !!d && (new Date(d).getTime() - Date.now()) / 86400000 < 120
type Line = { item: StockItem; qty: number }

/** Pharmacist home: sales, Rx waiting, stock alerts. Also used as the Pharmacy "Overview" tab. */
export function PharmacyOverview({ go }: { go?: (tab: string) => void }) {
  const { t } = useApp()
  const [d, setD] = useState<Row | null>(null)
  useEffect(() => { api.pharmacyDashboard().then(setD) }, [])
  if (!d) return null
  const low = d.lowStock as Row[]
  const exp = d.expiring as Row[]
  const top = d.topItems as Row[]
  return (
    <div className="stack">
      <div className="grid g4">
        <Stat icon={<IndianRupee size={20} />} label={t('pharmacy.salesToday')} value={money(Number(d.salesToday))} sub={`${d.billsToday} bills · received ${money(Number(d.collectedToday ?? 0))}${((d.todayByMethod as Row[]) ?? []).map(x => ` · ${x.label} ${money(Number(x.amount))}`).join('')}`} tone="#15803d" />
        <Stat icon={<ClipboardList size={20} />} label={t('pharmacy.pendingRx')} value={String(d.pendingRx)} sub="Signed prescriptions not yet dispensed" tone="#1d4ed8" />
        <Stat icon={<AlertTriangle size={20} />} label={t('pharmacy.lowStock')} value={low.length} sub="At or below reorder level" tone="#b45309" />
        <Stat icon={<Package size={20} />} label={t('pharmacy.stockValue')} value={money(Number(d.stockValue))} sub={`${d.skus} medicines · customers owe ${money(Number(d.customerDues ?? 0))}`} />
      </div>
      <div className="split">
        <div className="card">
          <div className="card-head"><h3>Sales — last 7 days</h3>{go && <button className="btn sm" onClick={() => go('pos')}><ShoppingCart size={14} /> New sale</button>}</div>
          <div style={{ height: 240, padding: '12px 8px 4px' }}>
            <ResponsiveContainer>
              <BarChart data={d.week as Row[]}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} width={50} tickFormatter={v => '₹' + v} />
                <Tooltip formatter={(v: number) => money(v)} cursor={{ fill: 'var(--surface-2)' }} />
                <Bar dataKey="amount" fill="var(--primary)" radius={[6, 6, 0, 0]} barSize={26} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Top sellers (30 days)</h3></div>
          <table className="tbl"><tbody>{top.map((x, i) => (
            <tr key={i}><td><b>{String(x.label)}</b><div className="small muted">{String(x.qty)} units</div></td><td className="right mono">{money(Number(x.amount))}</td></tr>
          ))}</tbody></table>
          {top.length === 0 && <Empty text="No sales yet." />}
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="card-head"><h3><AlertTriangle size={15} style={{ verticalAlign: -2 }} /> Reorder now</h3>{go && <button className="btn ghost sm" onClick={() => go('inventory')}>Inventory →</button>}</div>
          <table className="tbl"><tbody>{low.map(x => (
            <tr key={String(x.id)}><td><b>{String(x.name)}</b><div className="small muted">{String(x.sku)}</div></td><td className="right"><span className="badge warn">{String(x.qty)} left</span><div className="small muted">reorder at {String(x.reorder_level)}</div></td></tr>
          ))}</tbody></table>
          {low.length === 0 && <Empty text="All items above reorder level." />}
        </div>
        <div className="card">
          <div className="card-head"><h3><CalendarClock size={15} style={{ verticalAlign: -2 }} /> {t('pharmacy.expiring')}</h3></div>
          <table className="tbl"><tbody>{exp.map(x => (
            <tr key={String(x.id)}><td><b>{String(x.name)}</b><div className="small muted">Batch {String(x.batch ?? '—')} · {String(x.qty)} units</div></td><td className="right"><span className="badge bad">{fmtDate(String(x.expiry))}</span></td></tr>
          ))}</tbody></table>
          {exp.length === 0 && <Empty text="Nothing expiring soon." />}
        </div>
      </div>
    </div>
  )
}

function RxQueue({ onDispense }: { onDispense: (r: RxCandidate) => void }) {
  const [list, setList] = useState<RxCandidate[]>([])
  useEffect(() => { api.rxQueue().then(setList) }, [])
  if (!list.length) return <div className="card"><Empty text="No prescriptions waiting. Signed OPD prescriptions appear here automatically." /></div>
  return (
    <div className="grid g2">
      {list.map(r => (
        <div className="card" key={r.encounterId}>
          <div className="card-head"><div><h3>{r.patientName}</h3><div className="small muted">{r.uhid} · {r.doctorName} · {fmtDate(r.visitAt)} {fmtTime(r.visitAt)}</div></div>
            <button className="btn sm" onClick={() => onDispense(r)}>Dispense</button></div>
          <table className="tbl"><tbody>{r.lines.map((l, i) => (
            <tr key={i}><td><b>{l.drug}</b><div className="small muted">{l.frequency} · {l.duration}</div></td>
              <td className="right">{l.match ? <span className="badge ok">{l.match.qty} in stock</span> : <span className="badge bad">Not stocked</span>}</td></tr>
          ))}</tbody></table>
        </div>
      ))}
    </div>
  )
}

function Sales({ onReturn }: { onReturn: (saleNo: string) => void }) {
  const { cfg, can } = useApp()
  const [from, setFrom] = useState(new Date(Date.now() - 29 * 86400000).toLocaleDateString('en-CA'))
  const [to, setTo] = useState(today())
  const [list, setList] = useState<Sale[]>([])
  useEffect(() => { api.sales(from, to).then(setList) }, [from, to])
  return (
    <DataTable rows={list} rowKey={s => s.id} storageKey="pharmacy-sales" exportName="pharmacy_sales"
      title={<>Sales · {money(list.reduce((s, x) => s + Number(x.total), 0))}</>}
      toolbar={<div className="row small"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
      columns={[
        { key: 'saleNo', label: 'Bill', render: s => <b className="mono">{s.saleNo}</b> },
        { key: 'saleAt', label: 'Date', type: 'date', render: s => <span className="small">{fmtDate(s.saleAt)} {fmtTime(s.saleAt)}</span> },
        { key: 'customerName', label: 'Customer', render: s => <>{s.customerName}{s.encounterId && <span className="badge info" style={{ marginLeft: 6 }}>Rx</span>}</> },
        { key: 'items', label: 'Items', value: s => s.items.map(i => `${i.name} ×${i.qty}`).join(', '), render: s => <span className="small muted">{s.items.map(i => `${i.name} ×${i.qty}`).join(', ')}</span> },
        { key: 'method', label: 'Payment', type: 'enum', render: s => <span className="badge">{s.method}</span> },
        { key: 'soldBy', label: 'Sold by', type: 'enum', hidden: true },
        { key: 'discount', label: 'Discount', type: 'money', hidden: true },
        { key: 'tax', label: 'GST', type: 'money', hidden: true },
        { key: 'total', label: 'Total', type: 'money' },
        { key: 'due', label: 'Due', type: 'money', render: s => Number(s.due) > 0 ? <span className="badge warn">{money(Number(s.due))}</span> : <span className="muted">—</span> },
        { key: 'status', label: 'Status', type: 'enum', value: s => s.status === 'RETURNED' ? 'Returned' : s.status === 'PART_RETURNED' ? 'Part returned' : 'Completed', hidden: true },
        { key: 'doctorName', label: 'Doctor', hidden: true },
        { key: 'print', label: '', filterable: false, value: () => '', render: s => <div className="row" style={{ gap: 2, justifyContent: 'flex-end' }}>
          {can('PHM', 'edit') && s.status !== 'RETURNED' && <button className="icon-btn" title="Return" onClick={e => { e.stopPropagation(); onReturn(s.saleNo) }}><RotateCcw size={15} /></button>}
          <button className="icon-btn" title="Download PDF" onClick={e => { e.stopPropagation(); api.openFile(`/pdf/pharmacy-sale/${s.id}`, `${s.saleNo}.pdf`) }}><Download size={15} /></button>
          <button className="icon-btn" title="Reprint" onClick={e => { e.stopPropagation(); print.pharmacy(cfg, s) }}><Printer size={15} /></button></div> },
      ]} />
  )
}

function Ledger() {
  const [list, setList] = useState<StockTxn[]>([])
  useEffect(() => { api.ledger().then(setList) }, [])
  return (
    <DataTable rows={list} rowKey={x => x.id} storageKey="pharmacy-ledger" exportName="stock_ledger" title="Stock ledger" emptyText="No stock movements recorded yet."
      columns={[
        { key: 'at', label: 'When', type: 'date', render: x => <span className="small">{fmtDate(x.at)} {fmtTime(x.at)}</span> },
        { key: 'itemName', label: 'Item', render: x => <b>{x.itemName}</b> },
        { key: 'txnType', label: 'Type', type: 'enum', render: x => <span className={'badge ' + (x.qty >= 0 ? 'ok' : x.txnType === 'SALE' ? 'info' : 'warn')}>{x.txnType}</span> },
        { key: 'qty', label: 'Qty', type: 'number', render: x => <span style={{ color: x.qty < 0 ? 'var(--bad)' : 'var(--ok)' }}>{x.qty > 0 ? '+' : ''}{x.qty}</span> },
        { key: 'ref', label: 'Reference' },
        { key: 'userName', label: 'By', type: 'enum' },
      ]} />
  )
}

export default function Pharmacy() {
  const { t, can } = useApp()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'overview'
  const go = (k: string) => setParams({ tab: k })
  const [rx, setRx] = useState<RxCandidate | null>(null)
  const edit = can('PHM', 'edit')
  const titles: Record<string, [string, string]> = {
    overview: [t('page.pharmacy'), 'Today at the counter: sales, stock alerts, prescriptions and orders'],
    pos: ['New sale', 'Search or scan a medicine, set quantities, take payment, print or WhatsApp the bill'],
    rx: ['Prescriptions to dispense', 'Prescriptions signed in OPD, ready to sell in one click'],
    orders: ['Customer orders', 'Phone, WhatsApp and home-delivery orders'],
    inventory: ['Medicines & stock', 'Every medicine, batch, expiry and stock level'],
    purchase: ['Purchases', 'Enter supplier bills (stock in, with batch, expiry, free goods and GST) and purchase orders'],
    suppliers: ['Suppliers', 'Distributors, what you owe them, bills and payments'],
    returns: ['Returns', 'Customer returns, returns to suppliers and expiry write-offs'],
    customers: ['Customers & credit', 'Regular customers, what they owe, refill reminders'],
    count: ['Stock count', 'Count the shelves and correct the stock'],
    sales: ['Sales history', 'Every bill, searchable and downloadable'],
    ledger: ['Stock ledger', 'Every stock movement with who and why'],
  }
  if (tab === 'reports') return <Reports group="Pharmacy" />
  const [title, sub] = titles[tab] ?? titles.overview
  return (
    <>
      <PageHead title={title} sub={sub}>
        {edit && <button className="btn secondary" onClick={() => go('orders')}><Package size={16} /> Take order</button>}
        {edit && <button className="btn" onClick={() => { setRx(null); go('pos') }}><ShoppingCart size={16} /> New sale</button>}
      </PageHead>
      {tab === 'overview' && <PharmacyOverview go={go} />}
      {tab === 'pos' && <PharmacyBilling preload={rx} onDone={() => setRx(null)} />}
      {tab === 'rx' && <RxQueue onDispense={r => { setRx(r); go('pos') }} />}
      {tab === 'orders' && <PharmacyOrders />}
      {tab === 'inventory' && <Medicines />}
      {tab === 'purchase' && <Purchases />}
      {tab === 'suppliers' && <SuppliersDues />}
      {tab === 'returns' && <Returns saleNo={params.get('bill') ?? undefined} />}
      {tab === 'customers' && <Customers />}
      {tab === 'count' && <StockCount />}
      {tab === 'sales' && <Sales onReturn={no => setParams({ tab: 'returns', bill: no })} />}
      {tab === 'ledger' && <Ledger />}
    </>
  )
}
