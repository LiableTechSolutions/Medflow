import { useEffect, useMemo, useState } from 'react'
import { PackageCheck, Plus, Receipt, Search, Trash2, Truck, Wand2 } from 'lucide-react'
import { api, CustomerOrder, OrderLine, Patient, PurchaseOrder, StockItem, Supplier } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, fmtTime, Modal, money, PatientPicker, Status, Switch } from '../app/ui'
import { print } from '../app/printDocs'

export const CHANNELS = ['PHONE', 'WHATSAPP', 'WALKIN', 'ONLINE']
const PH_FLOW = ['NEW', 'CONFIRMED', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED']
const tone = (s: string) => ({ NEW: 'info', CONFIRMED: 'primary', PACKED: 'warn', OUT_FOR_DELIVERY: 'warn', DELIVERED: 'ok', SCHEDULED: 'primary', COLLECTED: 'ok', CANCELLED: 'bad', ORDERED: 'info', RECEIVED: 'ok' } as Record<string, string>)[s] ?? ''
export const StatusPill = ({ s }: { s: string }) => <span className={'badge ' + tone(s)}>{s.replace(/_/g, ' ').toLowerCase()}</span>

/** Item picker over current stock, used by orders and purchase orders. */
function StockSearch({ stock, onPick, placeholder = 'Search medicine / SKU to add' }: { stock: StockItem[]; onPick: (s: StockItem) => void; placeholder?: string }) {
  const [q, setQ] = useState('')
  const matches = useMemo(() => q.trim() ? stock.filter(s => (s.name + s.sku).toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [], [q, stock])
  return (
    <div className="search" style={{ maxWidth: 'none' }}><Search size={16} />
      <input value={q} placeholder={placeholder} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && matches[0]) { onPick(matches[0]); setQ('') } }} />
      {matches.length > 0 && <div className="search-results" style={{ zIndex: 70 }}>{matches.map(m => (
        <button key={m.id} onMouseDown={() => { onPick(m); setQ('') }}><div style={{ flex: 1 }}><div className="bold">{m.name}</div><div className="small muted">{m.sku} · {m.qty} in stock</div></div><span className="mono">{money(m.mrp)}</span></button>))}</div>}
    </div>
  )
}

// ------------------------------------------------------------------ customer orders

export function PharmacyOrders() {
  const { toast, can, cfg } = useApp()
  const [list, setList] = useState<CustomerOrder[]>([])
  const [stock, setStock] = useState<StockItem[]>([])
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState<CustomerOrder | null>(null)
  const load = () => api.pharmacyOrders().then(setList)
  useEffect(() => { load(); api.inventory().then(setStock) }, [])
  const edit = can('PHM', 'edit')
  const counts = PH_FLOW.map(s => [s, list.filter(o => o.status === s).length] as const)

  const move = async (o: CustomerOrder, status: string, assignedTo?: string) => {
    try { const u = await api.pharmacyOrderStatus(o.id, status, assignedTo); setOpen(u); load(); toast(`${o.orderNo} → ${status.replace(/_/g, ' ').toLowerCase()}`) } catch (e) { toast((e as Error).message, true) }
  }
  const bill = async (o: CustomerOrder, method: string) => {
    try {
      const u = await api.billPharmacyOrder(o.id, method); setOpen(u); load()
      if (u.refId) { const s = (await api.sales(new Date(Date.now() - 86400000).toLocaleDateString('en-CA'), new Date().toLocaleDateString('en-CA'))).find(x => x.id === u.refId); if (s) print.pharmacy(cfg, s) }
      toast('Billed — stock deducted')
    } catch (e) { toast((e as Error).message, true) }
  }

  return (
    <div className="stack">
      <div className="grid g4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))' }}>
        {counts.map(([s, n]) => <div key={s} className="card stat" style={{ padding: 14 }}><div><div className="stat-label" style={{ textTransform: 'capitalize' }}>{s.replace(/_/g, ' ').toLowerCase()}</div><div className="stat-value">{n}</div></div></div>)}
      </div>
      <DataTable rows={list} rowKey={o => o.id} storageKey="pharmacy-orders" exportName="pharmacy_orders" onRowClick={setOpen}
        actions={edit && <button className="btn sm" onClick={() => setCreating(true)}><Plus size={14} /> Take order</button>} title="Customer orders"
        columns={[
          { key: 'orderNo', label: 'Order', render: o => <b className="mono">{o.orderNo}</b> },
          { key: 'createdAt', label: 'Placed', type: 'date', render: o => <span className="small">{fmtDate(o.createdAt)} {fmtTime(o.createdAt)}</span> },
          { key: 'customerName', label: 'Customer', render: o => <><b>{o.customerName}</b><div className="small muted">{o.phone}</div></> },
          { key: 'address', label: 'Address', hidden: true },
          { key: 'channel', label: 'Channel', type: 'enum', render: o => <span className="badge">{o.channel.toLowerCase()}</span> },
          { key: 'items', label: 'Items', value: o => o.items.map(i => `${i.name} ×${i.qty}`).join(', '), render: o => <span className="small muted">{o.items.map(i => `${i.name} ×${i.qty}`).join(', ')}</span> },
          { key: 'assignedTo', label: 'Assigned to' },
          { key: 'total', label: 'Amount', type: 'money' },
          { key: 'billed', label: 'Billed', type: 'enum', value: o => o.refId ? 'Billed' : 'Not billed', render: o => o.refId ? <span className="badge ok">billed</span> : <span className="badge">pending</span> },
          { key: 'status', label: 'Status', type: 'enum', render: o => <StatusPill s={o.status} /> },
        ]} />
      {creating && <NewOrderModal type="PHARMACY" stock={stock} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load() }} />}
      {open && (
        <Modal title={`${open.orderNo} · ${open.customerName}`} wide onClose={() => setOpen(null)}
          footer={edit && <>
            {open.status !== 'CANCELLED' && open.status !== 'DELIVERED' && <button className="btn secondary" style={{ marginRight: 'auto' }} onClick={() => move(open, 'CANCELLED')}>Cancel order</button>}
            {!open.refId && open.status !== 'CANCELLED' && ['CASH', 'UPI', 'CARD'].map(m => <button key={m} className="btn secondary" onClick={() => bill(open, m)}><Receipt size={14} /> Bill · {m}</button>)}
            {(() => { const i = PH_FLOW.indexOf(open.status); const next = PH_FLOW[i + 1]; return i >= 0 && next ? <button className="btn" onClick={() => move(open, next, next === 'OUT_FOR_DELIVERY' ? prompt('Delivery person', open.assignedTo ?? '') ?? undefined : undefined)}>Mark {next.replace(/_/g, ' ').toLowerCase()}</button> : null })()}
          </>}>
          <div className="stack">
            <div className="row" style={{ gap: 6 }}>{PH_FLOW.map((s, i) => (
              <span key={s} className={'badge ' + (PH_FLOW.indexOf(open.status) >= i ? 'ok' : '')}>{i + 1}. {s.replace(/_/g, ' ').toLowerCase()}</span>))}{open.status === 'CANCELLED' && <StatusPill s="CANCELLED" />}</div>
            <div className="grid g2 small">
              <div><span className="muted">Phone:</span> {open.phone || '—'}</div><div><span className="muted">Channel:</span> {open.channel}</div>
              <div><span className="muted">Address:</span> {open.address || 'Pickup'}</div><div><span className="muted">Assigned:</span> {open.assignedTo || '—'}</div>
            </div>
            {open.notes && <div className="alert info">{open.notes}</div>}
            <table className="tbl"><thead><tr><th>Item</th><th className="right">Qty</th><th className="right">Price</th><th className="right">Amount</th></tr></thead>
              <tbody>{open.items.map(i => <tr key={i.id}><td>{i.name}</td><td className="right">{i.qty}</td><td className="right mono">{money(i.price)}</td><td className="right mono">{money(i.price * i.qty)}</td></tr>)}</tbody></table>
            <div className="row bold"><span>Total</span><span className="spacer" /><span className="mono">{money(open.total)}</span></div>
            {open.refId && <div className="alert info"><PackageCheck size={16} /> Billed — stock deducted and visible in Sales history.</div>}
          </div>
        </Modal>
      )}
    </div>
  )
}

/** Shared order-taking form: pharmacy items or lab tests/packages. */
export function NewOrderModal({ type, stock = [], onClose, onSaved }: { type: 'PHARMACY' | 'LAB'; stock?: StockItem[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp()
  const [patient, setPatient] = useState<Patient | null>(null)
  const [f, setF] = useState({ customerName: '', phone: '', address: '', channel: 'PHONE', notes: '', scheduledAt: '', assignedTo: '' })
  const [lines, setLines] = useState<OrderLine[]>([])
  const [catalog, setCatalog] = useState<{ refId: number; kind: 'TEST' | 'PACKAGE'; name: string; price: number; sub: string }[]>([])
  useEffect(() => {
    if (type !== 'LAB') return
    Promise.all([api.labPackages(), api.labTests()]).then(([p, t]) => setCatalog([
      ...p.filter(x => x.active).map(x => ({ refId: x.id!, kind: 'PACKAGE' as const, name: x.name, price: Number(x.price), sub: `Package · ${x.testIds.length} tests` })),
      ...t.filter(x => x.active).map(x => ({ refId: x.id, kind: 'TEST' as const, name: x.name, price: Number(x.price), sub: `${x.code} · ${x.sample}` })),
    ]))
  }, [type])
  useEffect(() => { if (patient) setF(x => ({ ...x, phone: patient.phone ?? x.phone, address: patient.address ?? x.address })) }, [patient])
  const total = lines.reduce((s, l) => s + l.price * l.qty, 0)
  const save = async () => {
    if (!patient && !f.customerName.trim()) return toast('Choose a patient or enter a customer name', true)
    if (!lines.length) return toast('Add at least one item', true)
    try {
      const body = { patientId: patient?.id, customerName: patient?.fullName ?? f.customerName, phone: f.phone, address: f.address, channel: f.channel, notes: f.notes,
        assignedTo: f.assignedTo || undefined, scheduledAt: f.scheduledAt ? f.scheduledAt + ':00' : undefined, items: lines }
      const o = type === 'LAB' ? await api.createLabBooking(body) : await api.createPharmacyOrder(body)
      toast(`Order ${o.orderNo} created`); onSaved()
    } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title={type === 'LAB' ? 'New home-collection booking' : 'Take a pharmacy order'} wide onClose={onClose}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>{lines.length} items · <b>{money(total)}</b></span><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Create order</button></>}>
      <div className="stack">
        <PatientPicker value={patient} onChange={setPatient} placeholder="Existing patient (optional) — or enter details below" />
        <div className="form-grid">
          {!patient && <label className="field">Customer name<input value={f.customerName} onChange={e => setF({ ...f, customerName: e.target.value })} /></label>}
          <label className="field">Phone<input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></label>
          <label className="field">Channel<select value={f.channel} onChange={e => setF({ ...f, channel: e.target.value })}>{CHANNELS.map(c => <option key={c}>{c}</option>)}</select></label>
          <label className="field full">{type === 'LAB' ? 'Collection address' : 'Delivery address (blank = pickup)'}<input value={f.address} onChange={e => setF({ ...f, address: e.target.value })} /></label>
          {type === 'LAB' && <label className="field">Collection slot<input type="datetime-local" value={f.scheduledAt} onChange={e => setF({ ...f, scheduledAt: e.target.value })} /></label>}
          {type === 'LAB' && <label className="field">Phlebotomist<input value={f.assignedTo} onChange={e => setF({ ...f, assignedTo: e.target.value })} placeholder="Optional" /></label>}
          <label className="field full">Notes<input value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} placeholder={type === 'LAB' ? 'e.g. Fasting sample, reach by 8 am' : 'e.g. Prescription received on WhatsApp'} /></label>
        </div>
        {type === 'PHARMACY'
          ? <StockSearch stock={stock} onPick={s => setLines(ls => ls.some(l => l.refId === s.id) ? ls.map(l => l.refId === s.id ? { ...l, qty: l.qty + 1 } : l) : [...ls, { refId: s.id!, kind: 'ITEM', name: s.name, qty: 1, price: Number(s.mrp) }])} />
          : <div className="row" style={{ gap: 6 }}>{catalog.map(c => {
              const on = lines.some(l => l.refId === c.refId && l.kind === c.kind)
              return <button key={c.kind + c.refId} className={'btn sm ' + (on ? '' : 'secondary')} title={c.sub}
                onClick={() => setLines(ls => on ? ls.filter(l => !(l.refId === c.refId && l.kind === c.kind)) : [...ls, { refId: c.refId, kind: c.kind, name: c.name, qty: 1, price: c.price }])}>
                {c.kind === 'PACKAGE' && '📦 '}{c.name} · {money(c.price)}</button>
            })}</div>}
        {lines.length > 0 && (
          <table className="tbl"><thead><tr><th>Item</th><th>Qty</th><th className="right">Amount</th><th /></tr></thead>
            <tbody>{lines.map((l, i) => (
              <tr key={l.kind + l.refId}><td>{l.name}</td>
                <td>{type === 'PHARMACY' ? <input type="number" min={1} style={{ width: 70 }} value={l.qty} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x))} /> : 1}</td>
                <td className="right mono">{money(l.price * l.qty)}</td>
                <td><button className="icon-btn" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={14} /></button></td></tr>))}
            </tbody></table>
        )}
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ purchase orders & suppliers

export function PurchaseOrders() {
  const { toast, can } = useApp()
  const [list, setList] = useState<PurchaseOrder[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [stock, setStock] = useState<StockItem[]>([])
  const [creating, setCreating] = useState<{ supplierId?: number; items: { itemId?: number; name: string; qty: number; rate: number }[]; expectedDate: string; notes: string } | null>(null)
  const [receiving, setReceiving] = useState<PurchaseOrder | null>(null)
  const [grn, setGrn] = useState<Record<number, { receivedQty: number; batch: string; expiry: string }>>({})
  const load = () => api.purchaseOrders().then(setList)
  useEffect(() => { load(); api.suppliers().then(setSuppliers); api.inventory().then(setStock) }, [])
  const edit = can('PHM', 'edit')

  const suggest = async () => {
    const s = await api.reorderSuggestions()
    setCreating({ supplierId: suppliers[0]?.id, expectedDate: '', notes: 'Auto-suggested from low stock',
      items: s.map(x => ({ itemId: Number(x.id), name: String(x.name), qty: Math.max(1, Number(x.suggested)), rate: Math.round(Number(x.mrp) * 0.7) })) })
  }
  const create = async () => {
    if (!creating?.supplierId || !creating.items.length) return toast('Choose a supplier and add items', true)
    try { const p = await api.createPo({ supplierId: creating.supplierId, expectedDate: creating.expectedDate || undefined, notes: creating.notes, items: creating.items }); setCreating(null); load(); toast(`${p.poNo} created`) }
    catch (e) { toast((e as Error).message, true) }
  }
  const openReceive = (p: PurchaseOrder) => { setReceiving(p); setGrn(Object.fromEntries(p.items.map(i => [i.id!, { receivedQty: i.qty, batch: '', expiry: '' }]))) }
  const receive = async () => {
    if (!receiving) return
    try {
      await api.receivePo(receiving.id, receiving.items.map(i => ({ id: i.id!, receivedQty: grn[i.id!]?.receivedQty ?? 0, batch: grn[i.id!]?.batch || undefined, expiry: grn[i.id!]?.expiry || undefined })))
      setReceiving(null); load(); api.inventory().then(setStock); toast('Goods received — stock updated')
    } catch (e) { toast((e as Error).message, true) }
  }

  return (
    <>
      <DataTable rows={list} rowKey={p => p.id} storageKey="purchase-orders" exportName="purchase_orders" title="Purchase orders"
        onRowClick={p => p.status === 'ORDERED' && edit ? openReceive(p) : undefined}
        actions={edit && <><button className="btn secondary sm" onClick={suggest}><Wand2 size={14} /> Suggest from low stock</button>
          <button className="btn sm" onClick={() => setCreating({ supplierId: suppliers[0]?.id, items: [], expectedDate: '', notes: '' })}><Plus size={14} /> New PO</button></>}
        columns={[
          { key: 'poNo', label: 'PO', render: p => <b className="mono">{p.poNo}</b> },
          { key: 'orderDate', label: 'Ordered', type: 'date' },
          { key: 'supplierName', label: 'Supplier', type: 'enum' },
          { key: 'items', label: 'Items', value: p => p.items.map(i => `${i.name} ×${i.qty}`).join(', '), render: p => <span className="small muted">{p.items.map(i => `${i.name} ×${i.qty}`).join(', ')}</span> },
          { key: 'expectedDate', label: 'Expected', type: 'date' },
          { key: 'total', label: 'Value', type: 'money' },
          { key: 'status', label: 'Status', type: 'enum', render: p => <>{<StatusPill s={p.status} />}{p.status === 'ORDERED' && edit && <span className="small muted"> · click to receive</span>}</> },
        ]} />
      {creating && (
        <Modal title="New purchase order" wide onClose={() => setCreating(null)}
          footer={<><span className="muted" style={{ marginRight: 'auto' }}>{money(creating.items.reduce((s, i) => s + i.qty * i.rate, 0))}</span><button className="btn secondary" onClick={() => setCreating(null)}>Cancel</button><button className="btn" onClick={create}>Place order</button></>}>
          <div className="stack">
            <div className="form-grid">
              <label className="field">Supplier<select value={creating.supplierId ?? ''} onChange={e => setCreating({ ...creating, supplierId: Number(e.target.value) })}>{suppliers.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              <label className="field">Expected delivery<input type="date" value={creating.expectedDate} onChange={e => setCreating({ ...creating, expectedDate: e.target.value })} /></label>
              <label className="field full">Notes<input value={creating.notes} onChange={e => setCreating({ ...creating, notes: e.target.value })} /></label>
            </div>
            <StockSearch stock={stock} onPick={s => setCreating(c => c && ({ ...c, items: [...c.items, { itemId: s.id, name: s.name, qty: Math.max(1, s.reorderLevel * 2), rate: Math.round(Number(s.mrp) * 0.7) }] }))} placeholder="Add item from inventory" />
            <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setCreating({ ...creating, items: [...creating.items, { name: '', qty: 10, rate: 0 }] })}><Plus size={12} /> New item not in inventory</button>
            {creating.items.length > 0 && <table className="tbl"><thead><tr><th>Item</th><th>Qty</th><th>Purchase rate</th><th className="right">Amount</th><th /></tr></thead>
              <tbody>{creating.items.map((it, i) => {
                const set = (p: Partial<typeof it>) => setCreating({ ...creating, items: creating.items.map((x, j) => j === i ? { ...x, ...p } : x) })
                return <tr key={i}><td>{it.itemId ? it.name : <input value={it.name} placeholder="Item name" onChange={e => set({ name: e.target.value })} style={{ width: '100%' }} />}</td>
                  <td><input type="number" min={1} style={{ width: 80 }} value={it.qty} onChange={e => set({ qty: Math.max(1, Number(e.target.value)) })} /></td>
                  <td><input type="number" style={{ width: 90 }} value={it.rate} onChange={e => set({ rate: Number(e.target.value) })} /></td>
                  <td className="right mono">{money(it.qty * it.rate)}</td><td><button className="icon-btn" onClick={() => setCreating({ ...creating, items: creating.items.filter((_, j) => j !== i) })}><Trash2 size={14} /></button></td></tr>
              })}</tbody></table>}
          </div>
        </Modal>
      )}
      {receiving && (
        <Modal title={`Receive ${receiving.poNo} · ${receiving.supplierName}`} wide onClose={() => setReceiving(null)}
          footer={<><button className="btn secondary" style={{ marginRight: 'auto' }} onClick={async () => { await api.cancelPo(receiving.id); setReceiving(null); load(); toast('PO cancelled') }}>Cancel PO</button>
            <button className="btn secondary" onClick={() => setReceiving(null)}>Close</button><button className="btn" onClick={receive}><Truck size={16} /> Receive into stock</button></>}>
          <table className="tbl"><thead><tr><th>Item</th><th>Ordered</th><th>Received</th><th>Batch</th><th>Expiry</th></tr></thead>
            <tbody>{receiving.items.map(i => {
              const g = grn[i.id!] ?? { receivedQty: 0, batch: '', expiry: '' }
              const set = (p: Partial<typeof g>) => setGrn({ ...grn, [i.id!]: { ...g, ...p } })
              return <tr key={i.id}><td><b>{i.name}</b>{!i.itemId && <div className="small muted">New — will be added to inventory</div>}</td><td>{i.qty}</td>
                <td><input type="number" min={0} style={{ width: 80 }} value={g.receivedQty} onChange={e => set({ receivedQty: Math.max(0, Number(e.target.value)) })} /></td>
                <td><input style={{ width: 100 }} value={g.batch} onChange={e => set({ batch: e.target.value })} /></td>
                <td><input type="date" value={g.expiry} onChange={e => set({ expiry: e.target.value })} /></td></tr>
            })}</tbody></table>
        </Modal>
      )}
    </>
  )
}

export function Suppliers() {
  const { toast, can } = useApp()
  const [list, setList] = useState<Supplier[]>([])
  const [edit, setEdit] = useState<Supplier | null>(null)
  useEffect(() => { api.suppliers().then(setList) }, [])
  const save = async () => { if (!edit?.name.trim()) return toast('Name is required', true); setList(await api.saveSupplier(edit)); setEdit(null); toast('Supplier saved') }
  return (
    <>
      <DataTable rows={list} rowKey={s => s.id!} storageKey="suppliers" exportName="suppliers" title="Suppliers" onRowClick={s => can('PHM', 'edit') && setEdit(s)}
        actions={can('PHM', 'edit') && <button className="btn sm" onClick={() => setEdit({ name: '', active: true })}><Plus size={14} /> Add supplier</button>}
        columns={[
          { key: 'name', label: 'Supplier', render: s => <b>{s.name}</b> },
          { key: 'contact', label: 'Contact' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
          { key: 'gstin', label: 'GSTIN' }, { key: 'address', label: 'Address', hidden: true },
          { key: 'active', label: 'Status', type: 'enum', value: s => s.active ? 'Active' : 'Inactive', render: s => <span className={'badge ' + (s.active ? 'ok' : '')}>{s.active ? 'Active' : 'Inactive'}</span> },
        ]} />
      {edit && (
        <Modal title={edit.id ? 'Edit supplier' : 'Add supplier'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field full">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Contact person<input value={edit.contact ?? ''} onChange={e => setEdit({ ...edit, contact: e.target.value })} /></label>
            <label className="field">Phone<input value={edit.phone ?? ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} /></label>
            <label className="field">Email<input value={edit.email ?? ''} onChange={e => setEdit({ ...edit, email: e.target.value })} /></label>
            <label className="field">GSTIN<input value={edit.gstin ?? ''} onChange={e => setEdit({ ...edit, gstin: e.target.value })} /></label>
            <label className="field full">Address<input value={edit.address ?? ''} onChange={e => setEdit({ ...edit, address: e.target.value })} /></label>
            {edit.id && <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active</div>}
          </div>
        </Modal>
      )}
    </>
  )
}

export { Status }
