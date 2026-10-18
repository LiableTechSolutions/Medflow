import { useEffect, useMemo, useState } from 'react'
import { PackageX, RotateCcw, Search, Truck } from 'lucide-react'
import { api, PharmacyReturn, Sale, StockItem, Supplier } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, fmtTime, Modal, money, today } from '../../app/ui'
import { packs } from './PharmacyBilling'

const KIND: Record<string, string> = { SALE: 'Customer return', SUPPLIER: 'Return to supplier', EXPIRY: 'Expiry / damage write-off' }

/** Returns: customer returns (refund), returns to the supplier, expiry / damage write-offs. */
export default function Returns({ saleNo }: { saleNo?: string }) {
  const { can } = useApp()
  const [from, setFrom] = useState(new Date(Date.now() - 89 * 86400000).toLocaleDateString('en-CA'))
  const [to, setTo] = useState(today())
  const [list, setList] = useState<PharmacyReturn[]>([])
  const [mode, setMode] = useState<'SALE' | 'SUPPLIER' | 'EXPIRY' | null>(saleNo ? 'SALE' : null)
  const load = () => api.pharmacyReturns(from, to).then(setList)
  useEffect(() => { load() }, [from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  const edit = can('PHM', 'edit')
  return (
    <>
      {edit && <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => setMode('SALE')}><RotateCcw size={16} /> Customer return</button>
        <button className="btn secondary" onClick={() => setMode('SUPPLIER')}><Truck size={16} /> Return to supplier</button>
        <button className="btn secondary" onClick={() => setMode('EXPIRY')}><PackageX size={16} /> Expiry / damage write-off</button>
      </div>}
      <DataTable rows={list} rowKey={r => r.id} storageKey="pharmacy-returns" exportName="returns" title="Returns & write-offs"
        toolbar={<div className="row small"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
        columns={[
          { key: 'return_no', label: 'No.', render: r => <b className="mono">{r.return_no}</b> },
          { key: 'at', label: 'When', type: 'date', render: r => <span className="small">{fmtDate(r.at)} {fmtTime(r.at)}</span> },
          { key: 'kind', label: 'Type', type: 'enum', value: r => KIND[r.kind] },
          { key: 'party', label: 'Customer / supplier', value: r => r.customer ?? r.supplier ?? '—' },
          { key: 'sale_no', label: 'Bill' },
          { key: 'item_list', label: 'Medicines', render: r => <span className="small muted">{r.item_list}</span> },
          { key: 'total', label: 'Value', type: 'money' },
          { key: 'refund_method', label: 'Refund', type: 'enum' },
          { key: 'reason', label: 'Reason' },
          { key: 'by_user', label: 'By', type: 'enum', hidden: true },
        ]} />
      {mode === 'SALE' && <CustomerReturn initialNo={saleNo} onClose={() => setMode(null)} onDone={load} />}
      {(mode === 'SUPPLIER' || mode === 'EXPIRY') && <StockReturn kind={mode} onClose={() => setMode(null)} onDone={load} />}
    </>
  )
}

function CustomerReturn({ initialNo, onClose, onDone }: { initialNo?: string; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp()
  const [no, setNo] = useState(initialNo ?? '')
  const [sale, setSale] = useState<Sale | null>(null)
  const [qty, setQty] = useState<Record<number, number>>({})
  const [method, setMethod] = useState('CASH')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const find = async (n = no) => {
    try { const s = await api.saleByNo(n.trim()); setSale(s); setQty({}) } catch (e) { toast((e as Error).message, true) }
  }
  useEffect(() => { if (initialNo) find(initialNo) }, [initialNo]) // eslint-disable-line react-hooks/exhaustive-deps
  const value = sale ? sale.items.reduce((s, i) => s + (qty[i.id] ?? 0) * Number(i.amount) / i.qty, 0) : 0
  const offDue = Math.min(Number(sale?.due ?? 0), value)
  const save = async () => {
    if (!sale) return
    const lines = Object.entries(qty).filter(([, q]) => q > 0).map(([id, q]) => ({ saleItemId: Number(id), qty: q }))
    if (!lines.length) return toast('Enter what is being returned', true)
    setBusy(true)
    try {
      const r = await api.returnSale(sale.id, { lines, refundMethod: method, reason: reason || undefined })
      toast(`${r.returnNo}: ${r.refund > 0 ? `refund ${money(r.refund)} by ${r.refundMethod}` : 'adjusted against the amount due'}`)
      onDone(); onClose()
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return (
    <Modal title="Customer return" wide onClose={onClose} footer={sale && <>
      <span className="small" style={{ marginRight: 'auto' }}>Return value <b>{money(value)}</b>{offDue > 0 && <> · {money(offDue)} reduces what they owe · refund {money(value - offDue)}</>}</span>
      <button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || value <= 0} onClick={save}>Save return</button></>}>
      <div className="row" style={{ gap: 8 }}>
        <div className="search" style={{ maxWidth: 260 }}><Search size={16} /><input placeholder="Bill number e.g. PH-00012" value={no} onChange={e => setNo(e.target.value)} onKeyDown={e => e.key === 'Enter' && find()} autoFocus /></div>
        <button className="btn secondary" onClick={() => find()}>Find bill</button>
      </div>
      {sale && <>
        <div className="small muted" style={{ margin: '10px 0' }}>{sale.saleNo} · {fmtDate(sale.saleAt)} · {sale.customerName} · total {money(sale.total)}{Number(sale.returned) > 0 ? ` · already returned ${money(Number(sale.returned))}` : ''}{Number(sale.due) > 0 ? ` · due ${money(Number(sale.due))}` : ''}</div>
        <table className="tbl">
          <thead><tr><th>Medicine</th><th>Batch</th><th>Sold</th><th>Already returned</th><th>Return now (units)</th><th className="right">Value</th></tr></thead>
          <tbody>{sale.items.map(i => {
            const left = i.qty - (i.returnedQty ?? 0)
            return (
              <tr key={i.id}><td><b>{i.name}</b></td><td className="mono">{i.batch}</td><td>{i.qty}</td><td>{i.returnedQty ?? 0}</td>
                <td><input type="number" min={0} max={left} style={{ width: 70 }} disabled={left <= 0} value={qty[i.id] ?? 0} aria-label={`Return ${i.name}`}
                  onChange={e => setQty({ ...qty, [i.id]: Math.max(0, Math.min(left, Number(e.target.value) || 0)) })} /></td>
                <td className="right mono">{money((qty[i.id] ?? 0) * Number(i.amount) / i.qty)}</td></tr>
            )
          })}</tbody>
        </table>
        <div className="form-grid" style={{ marginTop: 10 }}>
          <label className="field">Refund by<select value={method} onChange={e => setMethod(e.target.value)}>{['CASH', 'UPI', 'CARD'].map(m => <option key={m}>{m}</option>)}</select></label>
          <label className="field">Reason<input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Doctor changed the medicine" /></label>
        </div>
      </>}
    </Modal>
  )
}

function StockReturn({ kind, onClose, onDone }: { kind: 'SUPPLIER' | 'EXPIRY'; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp()
  const [items, setItems] = useState<StockItem[]>([])
  const [sups, setSups] = useState<Supplier[]>([])
  const [sup, setSup] = useState<number | ''>('')
  const [qty, setQty] = useState<Record<number, number>>({})
  const [q, setQ] = useState('')
  const [reason, setReason] = useState(kind === 'EXPIRY' ? 'Expired' : 'Near expiry')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.inventory().then(setItems); api.suppliers().then(l => { setSups(l); if (l[0]) setSup(l[0].id!) }) }, [])
  const in90 = new Date(Date.now() + 90 * 86400000).toLocaleDateString('en-CA')
  const shown = useMemo(() => items.filter(i => i.qty > 0 && (q ? (i.name + ' ' + (i.batch ?? '')).toLowerCase().includes(q.toLowerCase()) : kind === 'EXPIRY' ? i.expiry && i.expiry <= today() : i.expiry && i.expiry <= in90))
    .sort((a, b) => (a.expiry ?? '9').localeCompare(b.expiry ?? '9')), [items, q, kind, in90])
  // Write-off: expired batches are ticked with their full quantity.
  useEffect(() => { if (kind === 'EXPIRY') setQty(Object.fromEntries(items.filter(i => i.qty > 0 && i.expiry && i.expiry < today()).map(i => [i.id!, i.qty]))) }, [items, kind])
  const value = items.reduce((s, i) => s + (qty[i.id!] ?? 0) * Number(i.purchaseRate ?? 0) / (i.packSize || 1), 0)
  const save = async () => {
    const lines = Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => ({ itemId: Number(id), qty: n }))
    if (!lines.length) return toast('Choose the medicines and quantities', true)
    setBusy(true)
    try {
      const r = kind === 'EXPIRY' ? await api.writeOff({ lines, reason }) : await api.returnToSupplier({ supplierId: Number(sup), lines, reason })
      toast(`${r.returnNo} saved · ${money(r.total)} at cost`); onDone(); onClose()
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return (
    <Modal title={kind === 'EXPIRY' ? 'Expiry / damage write-off' : 'Return to supplier'} wide onClose={onClose}
      footer={<><span className="small" style={{ marginRight: 'auto' }}>Value at cost <b>{money(value)}</b>{kind === 'SUPPLIER' && ' — reduces what you owe the supplier'}</span>
        <button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || value <= 0 && !Object.values(qty).some(n => n > 0)} onClick={save}>Save</button></>}>
      <div className="form-grid">
        {kind === 'SUPPLIER' && <label className="field">Supplier<select value={sup} onChange={e => setSup(Number(e.target.value))}>{sups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        <label className="field">Reason<select value={reason} onChange={e => setReason(e.target.value)}>{(kind === 'EXPIRY' ? ['Expired', 'Damaged / broken', 'Spoiled (storage)', 'Recalled'] : ['Near expiry', 'Expired', 'Damaged in transit', 'Wrong item supplied', 'Recalled']).map(r => <option key={r}>{r}</option>)}</select></label>
        <label className="field">Find another medicine<input value={q} onChange={e => setQ(e.target.value)} placeholder="Name or batch" /></label>
      </div>
      <div className="small muted" style={{ margin: '6px 0' }}>{q ? 'Search results' : kind === 'EXPIRY' ? 'Expired batches (ticked with the full quantity)' : 'Batches expiring within 90 days'}</div>
      <table className="tbl">
        <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th>In stock</th><th>Units</th></tr></thead>
        <tbody>{shown.map(i => (
          <tr key={i.id}><td><b>{i.name}</b></td><td className="mono">{i.batch}</td><td><span className={'badge ' + (i.expiry && i.expiry < today() ? 'bad' : 'warn')}>{fmtDate(i.expiry)}</span></td>
            <td>{packs(i.qty, i.packSize || 1)}</td>
            <td><input type="number" min={0} max={i.qty} style={{ width: 80 }} value={qty[i.id!] ?? 0} aria-label={`Units of ${i.name}`}
              onChange={e => setQty({ ...qty, [i.id!]: Math.max(0, Math.min(i.qty, Number(e.target.value) || 0)) })} /></td></tr>))}
          {shown.length === 0 && <tr><td colSpan={5} className="muted small">Nothing here — search for a medicine above.</td></tr>}</tbody>
      </table>
    </Modal>
  )
}
