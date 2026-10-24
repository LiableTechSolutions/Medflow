import { useEffect, useMemo, useState } from 'react'
import { FileUp, Plus, Trash2 } from 'lucide-react'
import { Attachments } from '../../app/extras'
import { api, BillLine, PurchaseBill, PurchaseOrder, StockItem, Supplier } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, Modal, money, today } from '../../app/ui'
import { PurchaseOrders } from '../PharmacyOps'
import { CATEGORIES, GST_RATES } from './Medicines'
import { groupMeds } from './PharmacyBilling'

/** Purchases: supplier bills (goods received into stock) and purchase orders. */
export default function Purchases() {
  const [tab, setTab] = useState<'bills' | 'orders'>('bills')
  return (
    <>
      <div className="tabs"><button className={'tab' + (tab === 'bills' ? ' active' : '')} onClick={() => setTab('bills')}>Supplier bills (stock in)</button>
        <button className={'tab' + (tab === 'orders' ? ' active' : '')} onClick={() => setTab('orders')}>Purchase orders</button></div>
      {tab === 'bills' ? <SupplierBills /> : <PurchaseOrders />}
    </>
  )
}

function SupplierBills() {
  const { can } = useApp()
  const [from, setFrom] = useState(new Date(Date.now() - 89 * 86400000).toLocaleDateString('en-CA'))
  const [to, setTo] = useState(today())
  const [list, setList] = useState<PurchaseBill[]>([])
  const [entering, setEntering] = useState(false)
  const [view, setView] = useState<PurchaseBill | null>(null)
  const load = () => api.purchaseBills(from, to).then(setList)
  useEffect(() => { load() }, [from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <DataTable rows={list} rowKey={b => b.id} storageKey="pharmacy-supplier-bills" exportName="supplier_bills" onRowClick={setView}
        title={<>Supplier bills · {money(list.reduce((s, b) => s + Number(b.total), 0))}</>}
        toolbar={<div className="row small"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
        actions={can('PHM', 'edit') && <button className="btn sm" onClick={() => setEntering(true)}><Plus size={14} /> Enter supplier bill</button>}
        columns={[
          { key: 'entryNo', label: 'Entry', render: b => <b className="mono">{b.entryNo}</b> },
          { key: 'billNo', label: 'Supplier bill no.' },
          { key: 'billDate', label: 'Bill date', type: 'date', render: b => fmtDate(b.billDate) },
          { key: 'supplierName', label: 'Supplier', type: 'enum' },
          { key: 'lines', label: 'Medicines', type: 'number', value: b => b.items.length },
          { key: 'taxable', label: 'Taxable', type: 'money', hidden: true },
          { key: 'tax', label: 'GST', type: 'money' },
          { key: 'total', label: 'Total', type: 'money' },
          { key: 'due', label: 'Due', type: 'money', value: b => Number(b.total) - Number(b.paid), render: b => Number(b.total) - Number(b.paid) > 0 ? <span className="badge warn">{money(Number(b.total) - Number(b.paid))}</span> : <span className="badge ok">Paid</span> },
        ]} />
      {entering && <BillEntry onClose={() => setEntering(false)} onSaved={b => { setEntering(false); setView(b); load() }} />}
      {view && (
        <Modal title={`${view.entryNo} · ${view.supplierName} bill ${view.billNo}`} wide onClose={() => setView(null)}>
          <table className="tbl">
            <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th className="right">Packs + free</th><th className="right">Rate</th><th className="right">MRP</th><th className="right">GST</th><th className="right">Amount</th></tr></thead>
            <tbody>{view.items.map(i => <tr key={i.id}><td><b>{i.name}</b><div className="small muted">pack of {i.packSize}</div></td><td className="mono">{i.batch}</td><td>{fmtDate(i.expiry)}</td>
              <td className="right">{i.packs}{i.freePacks ? ` + ${i.freePacks}` : ''}</td><td className="right mono">{money(i.rate)}{Number(i.discountPct) > 0 && <div className="small muted">−{i.discountPct}%</div>}</td>
              <td className="right mono">{money(i.mrp)}</td><td className="right">{i.gstPct}%</td><td className="right mono">{money(i.amount)}</td></tr>)}</tbody>
          </table>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 18, marginTop: 10 }}><span>Taxable {money(view.taxable)}</span><span>GST {money(view.tax)}</span><b>Total {money(view.total)}</b><span>Paid {money(view.paid)}</span></div>
          <Attachments entity="purchase_bill" entityId={view.id} title="Scanned supplier bill" />
        </Modal>
      )}
    </>
  )
}

const emptyLine = (): BillLine => ({ name: '', batch: '', expiry: '', packs: 1, freePacks: 0, packSize: 10, rate: 0, mrp: 0, gstPct: 12, discountPct: 0, category: 'Tablet', hsn: '3004' })

/** Enter a supplier's bill line by line (or import a CSV, or start from a purchase order). Stock goes in when saved. */
export function BillEntry({ onClose, onSaved, po }: { onClose: () => void; onSaved: (b: PurchaseBill) => void; po?: PurchaseOrder }) {
  const { toast } = useApp()
  const [sups, setSups] = useState<Supplier[]>([])
  const [stock, setStock] = useState<StockItem[]>([])
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [h, setH] = useState({ supplierId: po?.supplierId ?? 0, billNo: '', billDate: today(), poId: po?.id ?? null as number | null, discount: 0, notes: '', paidNow: 0, payMethod: 'BANK' })
  const [lines, setLines] = useState<BillLine[]>([emptyLine()])
  const [busy, setBusy] = useState(false)
  const meds = useMemo(() => groupMeds(stock), [stock])
  useEffect(() => {
    api.suppliers().then(l => { const a = l.filter(s => s.active); setSups(a); if (!h.supplierId && a[0]) setH(x => ({ ...x, supplierId: a[0].id! })) })
    api.inventory().then(setStock)
    api.purchaseOrders().then(l => setOrders(l.filter(o => o.status === 'ORDERED')))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const fromPo = (o: PurchaseOrder | undefined) => {
    if (!o) return
    setH(x => ({ ...x, supplierId: o.supplierId, poId: o.id }))
    setLines(o.items.map(i => {
      const s = stock.find(x => x.id === i.itemId)
      const pack = s?.packSize || 1
      return { ...emptyLine(), itemId: i.itemId ?? null, sku: s?.sku, name: i.name, packs: Math.max(1, Math.round(i.qty / pack)), packSize: pack, rate: Number(i.rate) * pack,
        mrp: Number(s?.mrp ?? 0), gstPct: Number(s?.gstPct ?? 12), hsn: s?.hsn ?? '3004', category: s?.category ?? 'Tablet' }
    }))
  }
  useEffect(() => { if (po && stock.length) fromPo(po) }, [po, stock.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const setLine = (i: number, p: Partial<BillLine>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...p } : l))
  const pickMed = (i: number, nameTyped: string) => {
    const m = meds.find(x => x.name.toLowerCase() === nameTyped.trim().toLowerCase())
    if (m) { const f = m.batches[0] ?? stock.find(s => s.sku === m.sku)!; setLine(i, { name: m.name, sku: m.sku, itemId: null, packSize: m.packSize, gstPct: m.gstPct, mrp: Number(f.mrp), rate: Number(f.purchaseRate ?? 0), hsn: f.hsn ?? '3004', category: m.category }) }
    else setLine(i, { name: nameTyped, sku: undefined, itemId: null })
  }
  const totals = useMemo(() => {
    let taxable = 0, tax = 0
    lines.forEach(l => { const t = l.packs * l.rate * (1 - l.discountPct / 100); taxable += t; tax += t * l.gstPct / 100 })
    return { taxable, tax, total: Math.round(taxable + tax - h.discount) }
  }, [lines, h.discount])

  /** CSV columns (header row, any order): name, batch, expiry, packs/qty, free, pack/pack size, rate, mrp, gst, discount, hsn */
  const importCsv = async (f: File) => {
    const text = await f.text()
    const [head, ...rows] = text.split(/\r?\n/).filter(r => r.trim())
    const cols = head.split(',').map(c => c.trim().toLowerCase())
    const at = (names: string[]) => cols.findIndex(c => names.some(n => c.includes(n)))
    const ix = { name: at(['name', 'item', 'product']), batch: at(['batch']), expiry: at(['exp']), packs: at(['qty', 'pack q', 'packs', 'quantity']), free: at(['free']),
      pack: at(['pack size', 'pack', 'units']), rate: at(['rate', 'price', 'ptr']), mrp: at(['mrp']), gst: at(['gst', 'tax']), disc: at(['disc']), hsn: at(['hsn']) }
    const date = (v: string) => { const m = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/); if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
      const my = v.match(/^(\d{1,2})[/-](\d{2,4})$/); if (my) { const y = my[2].length === 2 ? '20' + my[2] : my[2]; const last = new Date(Number(y), Number(my[1]), 0).getDate(); return `${y}-${my[1].padStart(2, '0')}-${last}` } return v }
    const num = (v?: string) => Number((v ?? '').replace(/[^\d.]/g, '')) || 0
    const parsed = rows.map(r => r.split(',').map(x => x.trim())).filter(c => c[ix.name]).map(c => {
      const base = { ...emptyLine(), name: c[ix.name], batch: ix.batch >= 0 ? c[ix.batch] : '', expiry: ix.expiry >= 0 ? date(c[ix.expiry]) : '', packs: num(c[ix.packs]) || 1,
        freePacks: ix.free >= 0 ? num(c[ix.free]) : 0, packSize: ix.pack >= 0 ? num(c[ix.pack]) || 1 : 1, rate: num(c[ix.rate]), mrp: num(c[ix.mrp]),
        gstPct: ix.gst >= 0 ? num(c[ix.gst]) : 12, discountPct: ix.disc >= 0 ? num(c[ix.disc]) : 0, hsn: ix.hsn >= 0 ? c[ix.hsn] : '3004' }
      const m = meds.find(x => x.name.toLowerCase() === base.name.toLowerCase())
      return m ? { ...base, sku: m.sku, category: m.category } : base
    })
    if (!parsed.length) return toast('No lines found in the file (needs a header row with at least "name")', true)
    setLines(parsed); toast(`Read ${parsed.length} lines from ${f.name} — check them, then save`)
  }

  const save = async () => {
    if (!h.supplierId) return toast('Choose the supplier', true)
    if (!h.billNo.trim()) return toast("Enter the supplier's bill number", true)
    const ls = lines.filter(l => l.name.trim() && (l.packs > 0 || l.freePacks > 0))
    const bad = ls.find(l => !l.expiry || !l.batch.trim())
    if (bad) return toast(`Enter batch and expiry for ${bad.name}`, true)
    setBusy(true)
    try { onSaved(await api.savePurchaseBill({ ...h, lines: ls })); toast('Supplier bill saved — stock updated') } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }

  return (
    <Modal title="Enter supplier bill" wide onClose={onClose}
      footer={<><span className="small muted" style={{ marginRight: 'auto' }}>Taxable {money(totals.taxable)} · GST {money(totals.tax)} · <b>Total {money(totals.total)}</b></span>
        <button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save & add to stock'}</button></>}>
      <datalist id="med-names">{meds.map(m => <option key={m.sku} value={m.name} />)}</datalist>
      <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}>
        <label className="field">Supplier<select value={h.supplierId} onChange={e => setH({ ...h, supplierId: Number(e.target.value) })}>{sups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field">Supplier bill no.<input value={h.billNo} onChange={e => setH({ ...h, billNo: e.target.value })} autoFocus /></label>
        <label className="field">Bill date<input type="date" value={h.billDate} onChange={e => setH({ ...h, billDate: e.target.value })} /></label>
        <label className="field">From purchase order<select value={h.poId ?? ''} onChange={e => fromPo(orders.find(o => o.id === Number(e.target.value)))}>
          <option value="">—</option>{orders.map(o => <option key={o.id} value={o.id}>{o.poNo} · {o.supplierName}</option>)}</select></label>
      </div>
      <div className="tbl-wrap" style={{ marginTop: 10 }}><table className="tbl">
        <thead><tr><th style={{ minWidth: 180 }}>Medicine</th><th>Batch</th><th>Expiry</th><th>Packs</th><th>Free</th><th>Units / pack</th><th>Rate / pack</th><th>MRP / pack</th><th>GST</th><th>Disc %</th><th className="right">Amount</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => {
          const amt = l.packs * l.rate * (1 - l.discountPct / 100) * (1 + l.gstPct / 100)
          const isNew = l.name.trim() && !l.sku
          return (
            <tr key={i}>
              <td><input list="med-names" value={l.name} onChange={e => pickMed(i, e.target.value)} placeholder="Medicine" aria-label="Medicine" />
                {isNew && <div className="small" style={{ color: 'var(--info)' }}>New medicine · <select value={l.category} onChange={e => setLine(i, { category: e.target.value })} style={{ fontSize: 12, padding: 0 }}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></div>}</td>
              <td><input style={{ width: 90 }} value={l.batch} onChange={e => setLine(i, { batch: e.target.value })} aria-label="Batch" /></td>
              <td><input type="date" value={l.expiry} onChange={e => setLine(i, { expiry: e.target.value })} aria-label="Expiry" /></td>
              <td><input type="number" style={{ width: 64 }} min={0} value={l.packs} onChange={e => setLine(i, { packs: Math.max(0, Number(e.target.value) || 0) })} aria-label="Packs" /></td>
              <td><input type="number" style={{ width: 54 }} min={0} value={l.freePacks} onChange={e => setLine(i, { freePacks: Math.max(0, Number(e.target.value) || 0) })} aria-label="Free packs" /></td>
              <td><input type="number" style={{ width: 54 }} min={1} value={l.packSize} onChange={e => setLine(i, { packSize: Math.max(1, Number(e.target.value) || 1) })} aria-label="Units per pack" /></td>
              <td><input type="number" style={{ width: 78 }} min={0} value={l.rate} onChange={e => setLine(i, { rate: Number(e.target.value) || 0 })} aria-label="Rate" /></td>
              <td><input type="number" style={{ width: 78 }} min={0} value={l.mrp} onChange={e => setLine(i, { mrp: Number(e.target.value) || 0 })} aria-label="MRP" /></td>
              <td><select value={l.gstPct} onChange={e => setLine(i, { gstPct: Number(e.target.value) })} aria-label="GST">{GST_RATES.map(g => <option key={g} value={g}>{g}%</option>)}</select></td>
              <td><input type="number" style={{ width: 54 }} min={0} max={100} value={l.discountPct} onChange={e => setLine(i, { discountPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} aria-label="Discount" /></td>
              <td className="right mono">{money(amt)}</td>
              <td><button className="icon-btn" title="Remove line" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [emptyLine()])}><Trash2 size={14} /></button></td>
            </tr>
          )
        })}</tbody>
      </table></div>
      <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <button className="btn sm secondary" onClick={() => setLines([...lines, emptyLine()])}><Plus size={14} /> Add line</button>
        <label className="btn sm secondary" style={{ cursor: 'pointer' }}><FileUp size={14} /> Import CSV<input type="file" accept=".csv,text/csv" hidden onChange={e => e.target.files?.[0] && importCsv(e.target.files[0])} /></label>
        <span className="small muted">CSV header: name, batch, expiry, packs, free, pack size, rate, mrp, gst, discount, hsn</span>
      </div>
      <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))', marginTop: 10 }}>
        <label className="field">Bill discount ₹<input type="number" min={0} value={h.discount} onChange={e => setH({ ...h, discount: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <label className="field">Paid now ₹<input type="number" min={0} value={h.paidNow} onChange={e => setH({ ...h, paidNow: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <label className="field">Paid by<select value={h.payMethod} onChange={e => setH({ ...h, payMethod: e.target.value })}>{['BANK', 'CASH', 'UPI', 'CHEQUE'].map(m => <option key={m}>{m}</option>)}</select></label>
        <label className="field">Note<input value={h.notes} onChange={e => setH({ ...h, notes: e.target.value })} /></label>
      </div>
    </Modal>
  )
}
