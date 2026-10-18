import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, ShoppingBag } from 'lucide-react'
import { api, StockItem, Supplier } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, Modal, money } from '../../app/ui'
import { groupMeds, Med, packs } from './PharmacyBilling'

export const CATEGORIES = ['Tablet', 'Capsule', 'Syrup', 'Suspension', 'Drops', 'Injection', 'Insulin', 'Inhaler', 'Ointment', 'Cream', 'Powder', 'Device', 'Surgical', 'Consumable', 'FMCG']
export const SCHEDULES: [string, string][] = [['', 'Not set'], ['OTC', 'OTC (no prescription)'], ['G', 'Schedule G'], ['H', 'Schedule H'], ['H1', 'Schedule H1 (register)'], ['X', 'Schedule X (narcotic)']]
export const GST_RATES = [0, 5, 12, 18, 28]

const daysTo = (d?: string) => d ? Math.floor((new Date(d).getTime() - Date.now()) / 86400000) : Infinity
type Row = Med & { all: StockItem[]; totalQty: number; expiredQty: number; reorderLevel: number; purchaseRate: number; manufacturer?: string; hsn?: string; value: number }
type Filter = 'all' | 'low' | 'out' | 'exp90' | 'expired'

/** Medicines & stock: one row per medicine (all its batches together), with alerts and the batches inside. */
export default function Medicines() {
  const { toast, can } = useApp()
  const [items, setItems] = useState<StockItem[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [po, setPo] = useState(false)
  const load = () => api.inventory().then(setItems)
  useEffect(() => { load() }, [])
  const editable = can('PHM', 'edit')

  const rows: Row[] = useMemo(() => {
    const meds = groupMeds(items)
    return meds.map(m => {
      const all = items.filter(i => i.sku === m.sku)
      const f = all[0]
      return {
        ...m, all, totalQty: all.reduce((s, i) => s + i.qty, 0), expiredQty: all.filter(i => i.expiry && daysTo(i.expiry) < 0).reduce((s, i) => s + i.qty, 0),
        reorderLevel: f.reorderLevel, purchaseRate: Number(f.purchaseRate ?? 0), manufacturer: f.manufacturer, hsn: f.hsn,
        value: all.reduce((s, i) => s + i.qty * Number(i.mrp) / (i.packSize || 1), 0),
      }
    })
  }, [items])
  const counts = {
    low: rows.filter(r => r.stock > 0 && r.stock <= r.reorderLevel).length, out: rows.filter(r => r.stock <= 0).length,
    exp90: rows.filter(r => r.all.some(i => i.qty > 0 && daysTo(i.expiry) >= 0 && daysTo(i.expiry) <= 90)).length, expired: rows.filter(r => r.expiredQty > 0).length,
  }
  const shown = rows.filter(r => filter === 'all' ? true : filter === 'low' ? r.stock > 0 && r.stock <= r.reorderLevel : filter === 'out' ? r.stock <= 0
    : filter === 'exp90' ? r.all.some(i => i.qty > 0 && daysTo(i.expiry) >= 0 && daysTo(i.expiry) <= 90) : r.expiredQty > 0)
  const openRow = rows.find(r => r.sku === open)

  return (
    <>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {([['all', `All (${rows.length})`], ['low', `Low stock (${counts.low})`], ['out', `Out of stock (${counts.out})`], ['exp90', `Expiring in 90 days (${counts.exp90})`], ['expired', `Expired stock (${counts.expired})`]] as [Filter, string][])
          .map(([k, l]) => <button key={k} className={'btn sm ' + (filter === k ? '' : 'secondary')} onClick={() => setFilter(k)}>{l}</button>)}
        <span className="spacer" />
        {editable && counts.low + counts.out > 0 && <button className="btn sm secondary" onClick={() => setPo(true)}><ShoppingBag size={14} /> Order low stock from supplier</button>}
      </div>
      <DataTable rows={shown} rowKey={r => r.sku} storageKey="pharmacy-medicines" exportName="medicines" title="Medicines" onRowClick={r => setOpen(r.sku)}
        actions={editable && <button className="btn sm" onClick={() => setCreating(true)}><Plus size={14} /> Add medicine</button>}
        columns={[
          { key: 'name', label: 'Medicine', render: r => <><b>{r.name}</b> {r.schedule && r.schedule !== 'OTC' && <span className="badge warn">Sch {r.schedule}</span>}<div className="small muted">{r.generic ?? r.category}{r.manufacturer ? ' · ' + r.manufacturer : ''}</div></> },
          { key: 'generic', label: 'Salt / generic', hidden: true },
          { key: 'category', label: 'Form', type: 'enum' },
          { key: 'rack', label: 'Rack', type: 'enum' },
          { key: 'stock', label: 'In stock', type: 'number', render: r => <span className={'badge ' + (r.stock <= 0 ? 'bad' : r.stock <= r.reorderLevel ? 'warn' : 'ok')}>{packs(r.stock, r.packSize)}</span> },
          { key: 'batches', label: 'Batches', type: 'number', value: r => r.all.length },
          { key: 'nearestExpiry', label: 'Next expiry', type: 'date', render: r => r.nearestExpiry ? <span className={'badge ' + (daysTo(r.nearestExpiry) <= 90 ? 'bad' : '')}>{fmtDate(r.nearestExpiry)}</span> : <span className="muted">—</span> },
          { key: 'mrp', label: 'MRP / pack', type: 'money' },
          { key: 'purchaseRate', label: 'Cost / pack', type: 'money', hidden: true },
          { key: 'margin', label: 'Margin %', type: 'number', hidden: true, value: r => r.mrp ? Math.round((r.mrp / (1 + r.gstPct / 100) - r.purchaseRate) * 1000 / (r.mrp / (1 + r.gstPct / 100))) / 10 : 0 },
          { key: 'gstPct', label: 'GST %', type: 'number', hidden: true },
          { key: 'hsn', label: 'HSN', hidden: true },
          { key: 'value', label: 'Stock value', type: 'money', hidden: true },
          { key: 'reorderLevel', label: 'Reorder at', type: 'number', hidden: true },
          { key: 'sku', label: 'Code', hidden: true },
        ]} />
      {(openRow || creating) && <MedicineModal row={creating ? null : openRow!} editable={editable} onClose={() => { setOpen(null); setCreating(false) }}
        onSaved={list => { setItems(list); if (creating) { setCreating(false) } toast('Saved') }} />}
      {po && <LowStockPo rows={rows.filter(r => r.stock <= r.reorderLevel)} onClose={() => setPo(false)} />}
    </>
  )
}

const blankItem = (): StockItem => ({ sku: '', name: '', category: 'Tablet', batch: '', expiry: '', qty: 0, reorderLevel: 20, mrp: 0, packSize: 10, gstPct: 12, schedule: '', hsn: '3004', purchaseRate: 0 })

/** Medicine details (shared by all batches) and its batches. */
function MedicineModal({ row, editable, onClose, onSaved }: { row: Row | null; editable: boolean; onClose: () => void; onSaved: (l: StockItem[]) => void }) {
  const { toast } = useApp()
  const [m, setM] = useState<StockItem>(row ? { ...row.all[0] } : blankItem())
  const [batch, setBatch] = useState<StockItem | null>(null)
  const [adj, setAdj] = useState<{ item: StockItem; dir: 1 | -1 } | null>(null)
  const [adjQty, setAdjQty] = useState(1)
  const [reason, setReason] = useState('')
  const set = (p: Partial<StockItem>) => setM({ ...m, ...p })
  const save = async () => {
    if (!m.name.trim()) return toast('Enter the medicine name', true)
    try { onSaved(await api.saveStock({ ...m, expiry: m.expiry || undefined })); if (!row) onClose() } catch (e) { toast((e as Error).message, true) }
  }
  const saveBatch = async () => {
    if (!batch) return
    if (!batch.expiry) return toast('Enter the expiry date', true)
    try { onSaved(await api.saveStock({ ...m, ...batch, id: batch.id, sku: m.sku, expiry: batch.expiry || undefined })); setBatch(null) } catch (e) { toast((e as Error).message, true) }
  }
  const doAdjust = async () => {
    if (!adj) return
    try { onSaved(await api.adjustStock(adj.item.id!, adj.dir * adjQty, reason || undefined)); setAdj(null); setAdjQty(1); setReason('') } catch (e) { toast((e as Error).message, true) }
  }
  const pack = m.packSize || 1
  return (
    <Modal title={row ? row.name : 'Add medicine'} wide onClose={onClose}
      footer={editable ? <><button className="btn secondary" onClick={onClose}>Close</button><button className="btn" onClick={save}>{row ? 'Save details' : 'Add medicine'}</button></> : undefined}>
      <div className="form-grid">
        <label className="field full">Medicine name (as on the pack)<input value={m.name} onChange={e => set({ name: e.target.value })} disabled={!editable} autoFocus={!row} /></label>
        <label className="field">Salt / generic name<input value={m.genericName ?? ''} onChange={e => set({ genericName: e.target.value })} disabled={!editable} placeholder="e.g. Paracetamol 650 mg" /></label>
        <label className="field">Manufacturer<input value={m.manufacturer ?? ''} onChange={e => set({ manufacturer: e.target.value })} disabled={!editable} /></label>
        <label className="field">Form<select value={m.category} onChange={e => set({ category: e.target.value })} disabled={!editable}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="field">Units per pack (strip of …)<input type="number" min={1} value={pack} onChange={e => set({ packSize: Math.max(1, Number(e.target.value) || 1) })} disabled={!editable} /></label>
        <label className="field">Schedule<select value={m.schedule ?? ''} onChange={e => set({ schedule: e.target.value })} disabled={!editable}>{SCHEDULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field">GST %<select value={Number(m.gstPct ?? 12)} onChange={e => set({ gstPct: Number(e.target.value) })} disabled={!editable}>{GST_RATES.map(g => <option key={g} value={g}>{g}%</option>)}</select></label>
        <label className="field">HSN code<input value={m.hsn ?? ''} onChange={e => set({ hsn: e.target.value })} disabled={!editable} /></label>
        <label className="field">Rack / shelf<input value={m.rack ?? ''} onChange={e => set({ rack: e.target.value })} disabled={!editable} placeholder="e.g. A-3" /></label>
        <label className="field">Barcode<input value={m.barcode ?? ''} onChange={e => set({ barcode: e.target.value })} disabled={!editable} placeholder="Scan the pack" /></label>
        <label className="field">Reorder when stock falls to (units)<input type="number" min={0} value={m.reorderLevel} onChange={e => set({ reorderLevel: Math.max(0, Number(e.target.value) || 0) })} disabled={!editable} /></label>
        {!row && <>
          <div className="full small muted" style={{ marginTop: 6 }}>Opening stock (first batch) — or leave quantity 0 and enter it through a supplier bill.</div>
          <label className="field">Batch<input value={m.batch ?? ''} onChange={e => set({ batch: e.target.value })} /></label>
          <label className="field">Expiry<input type="date" value={m.expiry ?? ''} onChange={e => set({ expiry: e.target.value })} /></label>
          <label className="field">Quantity (units)<input type="number" min={0} value={m.qty} onChange={e => set({ qty: Math.max(0, Number(e.target.value) || 0) })} /></label>
          <label className="field">MRP per pack (₹, incl. GST)<input type="number" min={0} value={m.mrp} onChange={e => set({ mrp: Number(e.target.value) || 0 })} /></label>
          <label className="field">Purchase rate per pack (₹, before GST)<input type="number" min={0} value={m.purchaseRate ?? 0} onChange={e => set({ purchaseRate: Number(e.target.value) || 0 })} /></label>
        </>}
      </div>
      {row && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head"><h3>Batches</h3>{editable && <button className="btn sm" onClick={() => setBatch({ ...blankItem(), sku: m.sku, name: m.name, mrp: m.mrp, purchaseRate: m.purchaseRate })}><Plus size={14} /> Add batch</button>}</div>
          <table className="tbl">
            <thead><tr><th>Batch</th><th>Expiry</th><th>Stock</th><th className="right">MRP</th><th className="right">Cost</th><th /></tr></thead>
            <tbody>{row.all.map(b => {
              const d = daysTo(b.expiry)
              return (
                <tr key={b.id}><td className="mono">{b.batch ?? '—'}</td>
                  <td>{b.expiry ? <span className={'badge ' + (d < 0 ? 'bad' : d <= 90 ? 'warn' : '')}>{fmtDate(b.expiry)}{d < 0 ? ' · expired' : ''}</span> : '—'}</td>
                  <td>{packs(b.qty, pack)} <span className="small muted">({b.qty})</span></td>
                  <td className="right mono">{money(b.mrp)}</td><td className="right mono">{money(Number(b.purchaseRate ?? 0))}</td>
                  <td className="right">{editable && <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                    <button className="btn ghost sm" onClick={() => setBatch({ ...b })}>Edit</button>
                    <button className="btn ghost sm" title="Stock out / write-off" onClick={() => setAdj({ item: b, dir: -1 })}><Minus size={12} /></button>
                    <button className="btn ghost sm" title="Stock in" onClick={() => setAdj({ item: b, dir: 1 })}><Plus size={12} /></button></div>}</td></tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
      {batch && (
        <Modal title={batch.id ? `Batch ${batch.batch}` : 'New batch'} onClose={() => setBatch(null)}
          footer={<><button className="btn secondary" onClick={() => setBatch(null)}>Cancel</button><button className="btn" onClick={saveBatch}>Save batch</button></>}>
          <div className="form-grid">
            <label className="field">Batch<input value={batch.batch ?? ''} onChange={e => setBatch({ ...batch, batch: e.target.value })} autoFocus /></label>
            <label className="field">Expiry<input type="date" value={batch.expiry ?? ''} onChange={e => setBatch({ ...batch, expiry: e.target.value })} /></label>
            {!batch.id && <label className="field">Quantity (units)<input type="number" min={0} value={batch.qty} onChange={e => setBatch({ ...batch, qty: Math.max(0, Number(e.target.value) || 0) })} /></label>}
            <label className="field">MRP per pack<input type="number" value={batch.mrp} onChange={e => setBatch({ ...batch, mrp: Number(e.target.value) || 0 })} /></label>
            <label className="field">Purchase rate per pack<input type="number" value={batch.purchaseRate ?? 0} onChange={e => setBatch({ ...batch, purchaseRate: Number(e.target.value) || 0 })} /></label>
          </div>
        </Modal>
      )}
      {adj && (
        <Modal title={`${adj.dir > 0 ? 'Stock in' : 'Stock out / write-off'} — batch ${adj.item.batch ?? ''}`} onClose={() => setAdj(null)}
          footer={<><button className="btn secondary" onClick={() => setAdj(null)}>Cancel</button><button className="btn" onClick={doAdjust}>Confirm</button></>}>
          <div className="stack"><div className="muted">Now: <b>{packs(adj.item.qty, pack)}</b> ({adj.item.qty} units)</div>
            <label className="field">Units<input type="number" min={1} autoFocus value={adjQty} onChange={e => setAdjQty(Math.max(1, Number(e.target.value) || 1))} /></label>
            <label className="field">Reason<select value={reason} onChange={e => setReason(e.target.value)}>
              <option value="">{adj.dir > 0 ? 'Stock received' : 'Choose…'}</option>
              {(adj.dir > 0 ? ['Opening stock', 'Found in count', 'Transfer in'] : ['Damaged / broken', 'Issued to ward', 'Free sample given', 'Transfer out', 'Lost / theft']).map(r => <option key={r}>{r}</option>)}
            </select></label>
            <div className="small muted">Expired stock: use Returns → Expiry write-off; back to the distributor: Returns → Return to supplier.</div></div>
        </Modal>
      )}
    </Modal>
  )
}

/** Low / out-of-stock medicines → one purchase order to a supplier. */
function LowStockPo({ rows, onClose }: { rows: Row[]; onClose: () => void }) {
  const { toast } = useApp()
  const [sups, setSups] = useState<Supplier[]>([])
  const [sup, setSup] = useState<number | ''>('')
  const [lines, setLines] = useState(rows.map(r => ({ r, packs: Math.max(1, Math.ceil((r.reorderLevel * 2 - r.stock) / (r.packSize || 1))), on: true })))
  useEffect(() => { api.suppliers().then(l => { setSups(l.filter(s => s.active)); if (l[0]) setSup(l[0].id!) }) }, [])
  const create = async () => {
    if (!sup) return toast('Choose the supplier', true)
    const items = lines.filter(l => l.on && l.packs > 0).map(l => ({ itemId: l.r.all[0].id, name: l.r.name, qty: l.packs * (l.r.packSize || 1), rate: Number(l.r.purchaseRate) / (l.r.packSize || 1) }))
    if (!items.length) return toast('Choose at least one medicine', true)
    try { const po = await api.createPo({ supplierId: Number(sup), items }); toast(`Purchase order ${po.poNo} created`); onClose() } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title="Order low stock" wide onClose={onClose} footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={create}>Create purchase order</button></>}>
      <label className="field" style={{ maxWidth: 320 }}>Supplier<select value={sup} onChange={e => setSup(Number(e.target.value))}>{sups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <table className="tbl" style={{ marginTop: 10 }}>
        <thead><tr><th /><th>Medicine</th><th>In stock</th><th>Reorder at</th><th>Order (packs)</th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={l.r.sku}><td><input type="checkbox" checked={l.on} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, on: e.target.checked } : x))} /></td>
            <td><b>{l.r.name}</b><div className="small muted">pack of {l.r.packSize}</div></td><td>{packs(l.r.stock, l.r.packSize)}</td><td>{l.r.reorderLevel}</td>
            <td><input type="number" min={0} style={{ width: 80 }} value={l.packs} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, packs: Math.max(0, Number(e.target.value) || 0) } : x))} /></td></tr>))}</tbody>
      </table>
    </Modal>
  )
}
