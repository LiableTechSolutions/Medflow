import { useEffect, useState } from 'react'
import { Barcode as BarcodeIcon, CalendarClock, FlaskConical, MapPin, Package, Plus } from 'lucide-react'
import { api, CustomerOrder, LabOrder, LabPackage, LabTest } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, fmtTime, Modal, money, Status, Switch } from '../app/ui'
import { print } from '../app/printDocs'
import { NewOrderModal, StatusPill } from './PharmacyOps'

/** Home-collection bookings: phone / online orders that become lab orders once the sample is collected. */
export function HomeCollections() {
  const { toast, can, cfg } = useApp()
  const [list, setList] = useState<CustomerOrder[]>([])
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState<CustomerOrder | null>(null)
  const load = () => api.labBookings().then(setList)
  useEffect(() => { load() }, [])
  const edit = can('LAB', 'edit')
  const todayStr = new Date().toLocaleDateString('en-CA')
  const dueToday = list.filter(o => o.scheduledAt?.slice(0, 10) === todayStr && o.status !== 'COLLECTED' && o.status !== 'CANCELLED').length

  const status = async (o: CustomerOrder, s: string, assignedTo?: string) => {
    try { setOpen(await api.labBookingStatus(o.id, s, assignedTo)); load() } catch (e) { toast((e as Error).message, true) }
  }
  const collect = async (o: CustomerOrder) => {
    try {
      const u = await api.collectLabBooking(o.id); setOpen(u); load()
      toast('Sample collected — lab order created')
      if (u.refId) { const lo = (await api.labOrders()).find(x => x.id === u.refId); if (lo) print.label(cfg, lo) }
    } catch (e) { toast((e as Error).message, true) }
  }

  return (
    <div className="stack">
      <div className="grid g4">
        {[['New requests', list.filter(o => o.status === 'NEW').length], ['Scheduled', list.filter(o => o.status === 'SCHEDULED').length], ['Due today', dueToday], ['Collected', list.filter(o => o.status === 'COLLECTED').length]]
          .map(([l, n]) => <div key={l} className="card stat" style={{ padding: 14 }}><div><div className="stat-label">{l}</div><div className="stat-value">{n}</div></div></div>)}
      </div>
      <DataTable rows={list} rowKey={o => o.id} storageKey="lab-bookings" exportName="home_collections" title="Home collection bookings" onRowClick={setOpen}
        actions={edit && <button className="btn sm" onClick={() => setCreating(true)}><Plus size={14} /> New booking</button>}
        columns={[
          { key: 'orderNo', label: 'Booking', render: o => <b className="mono">{o.orderNo}</b> },
          { key: 'scheduledAt', label: 'Slot', type: 'date', render: o => o.scheduledAt ? <span className="small"><CalendarClock size={12} /> {fmtDate(o.scheduledAt)} {fmtTime(o.scheduledAt)}</span> : <span className="muted small">Not scheduled</span> },
          { key: 'customerName', label: 'Patient', render: o => <><b>{o.customerName}</b><div className="small muted">{o.phone}</div></> },
          { key: 'address', label: 'Address', render: o => <span className="small"><MapPin size={12} /> {o.address}</span> },
          { key: 'tests', label: 'Tests', value: o => o.items.map(i => i.name).join(', '), render: o => <span className="small muted">{o.items.map(i => (i.kind === 'PACKAGE' ? '📦 ' : '') + i.name).join(', ')}</span> },
          { key: 'assignedTo', label: 'Phlebotomist', type: 'enum' },
          { key: 'channel', label: 'Channel', type: 'enum', hidden: true },
          { key: 'total', label: 'Amount', type: 'money' },
          { key: 'status', label: 'Status', type: 'enum', render: o => <StatusPill s={o.status} /> },
        ]} />
      {creating && <NewOrderModal type="LAB" onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load() }} />}
      {open && (
        <Modal title={`${open.orderNo} · ${open.customerName}`} wide onClose={() => setOpen(null)}
          footer={edit && !['COLLECTED', 'CANCELLED'].includes(open.status) && <>
            <button className="btn secondary" style={{ marginRight: 'auto' }} onClick={() => status(open, 'CANCELLED')}>Cancel booking</button>
            <button className="btn secondary" onClick={() => { const p = prompt('Assign phlebotomist', open.assignedTo ?? ''); if (p !== null) status(open, 'SCHEDULED', p) }}>Assign / schedule</button>
            <button className="btn" onClick={() => collect(open)}><FlaskConical size={16} /> Mark sample collected</button></>}>
          <div className="stack">
            <div className="grid g2 small">
              <div><span className="muted">Phone:</span> {open.phone}</div><div><span className="muted">Slot:</span> {open.scheduledAt ? `${fmtDate(open.scheduledAt)} ${fmtTime(open.scheduledAt)}` : '—'}</div>
              <div><span className="muted">Address:</span> {open.address}</div><div><span className="muted">Phlebotomist:</span> {open.assignedTo || 'Unassigned'}</div>
            </div>
            {open.notes && <div className="alert info">{open.notes}</div>}
            <table className="tbl"><tbody>{open.items.map(i => <tr key={i.id}><td>{i.kind === 'PACKAGE' ? <Package size={14} /> : <FlaskConical size={14} />} {i.name}</td><td className="right mono">{money(i.price)}</td></tr>)}</tbody></table>
            <div className="row bold"><span>Total</span><span className="spacer" /><span className="mono">{money(open.total)}</span></div>
            {open.refId && <div className="alert info">Sample collected — the lab order is on the worklist under “Sample collected”.</div>}
          </div>
        </Modal>
      )}
    </div>
  )
}

export function Packages() {
  const { toast, can } = useApp()
  const [list, setList] = useState<LabPackage[]>([])
  const [tests, setTests] = useState<LabTest[]>([])
  const [edit, setEdit] = useState<LabPackage | null>(null)
  useEffect(() => { api.labPackages().then(setList); api.labTests().then(setTests) }, [])
  const testsValue = (p: LabPackage) => tests.filter(t => p.testIds.includes(t.id)).reduce((s, t) => s + Number(t.price), 0)
  const save = async () => {
    if (!edit?.name.trim() || !edit.code.trim() || !edit.testIds.length) return toast('Code, name and at least one test are required', true)
    try { setList(await api.saveLabPackage(edit)); setEdit(null); toast('Package saved') } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <>
      <DataTable rows={list} rowKey={p => p.id!} storageKey="lab-packages" exportName="lab_packages" title="Test packages & profiles" onRowClick={p => can('LAB', 'edit') && setEdit(p)}
        actions={can('LAB', 'edit') && <button className="btn sm" onClick={() => setEdit({ code: '', name: '', description: '', price: 0, active: true, testIds: [] })}><Plus size={14} /> New package</button>}
        columns={[
          { key: 'code', label: 'Code', render: p => <span className="mono small">{p.code}</span> },
          { key: 'name', label: 'Package', render: p => <><b>{p.name}</b><div className="small muted">{p.description}</div></> },
          { key: 'tests', label: 'Tests', value: p => tests.filter(t => p.testIds.includes(t.id)).map(t => t.code).join(', '), render: p => <span className="small">{tests.filter(t => p.testIds.includes(t.id)).map(t => t.code).join(', ')}</span> },
          { key: 'individual', label: 'If ordered separately', type: 'money', value: testsValue },
          { key: 'price', label: 'Package price', type: 'money' },
          { key: 'saving', label: 'Patient saves', type: 'money', value: p => Math.max(0, testsValue(p) - Number(p.price)) },
          { key: 'active', label: 'Status', type: 'enum', value: p => p.active ? 'Active' : 'Inactive', render: p => <span className={'badge ' + (p.active ? 'ok' : '')}>{p.active ? 'Active' : 'Inactive'}</span> },
        ]} />
      {edit && (
        <Modal title={edit.id ? `Edit ${edit.name}` : 'New package'} wide onClose={() => setEdit(null)}
          footer={<><span className="muted" style={{ marginRight: 'auto' }}>Tests worth {money(testsValue(edit))} · package {money(edit.price)}</span><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="stack">
            <div className="form-grid">
              <label className="field">Code<input value={edit.code} onChange={e => setEdit({ ...edit, code: e.target.value.toUpperCase() })} /></label>
              <label className="field">Package price (₹)<input type="number" value={edit.price} onChange={e => setEdit({ ...edit, price: Number(e.target.value) })} /></label>
              <label className="field full">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
              <label className="field full">Description (shown to patients)<input value={edit.description ?? ''} onChange={e => setEdit({ ...edit, description: e.target.value })} /></label>
              {edit.id && <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active</div>}
            </div>
            <div className="small bold muted">Tests included ({edit.testIds.length})</div>
            <div className="row" style={{ gap: 6 }}>{tests.filter(t => t.active).map(t => {
              const on = edit.testIds.includes(t.id)
              return <button key={t.id} className={'chip' + (on ? ' on' : '')} style={{ textTransform: 'none' }} onClick={() => setEdit({ ...edit, testIds: on ? edit.testIds.filter(x => x !== t.id) : [...edit.testIds, t.id] })}>{t.name} · {money(t.price)}</button>
            })}</div>
          </div>
        </Modal>
      )}
    </>
  )
}

/** Flat, filterable list view of lab orders (alternative to the kanban worklist). */
export function LabOrdersList({ orders, onOpen }: { orders: LabOrder[]; onOpen: (o: LabOrder) => void }) {
  const { cfg } = useApp()
  const tat = (o: LabOrder) => o.resultedAt ? Math.round((new Date(o.resultedAt).getTime() - new Date(o.orderedAt).getTime()) / 360000) / 10 : null
  return (
    <DataTable rows={orders} rowKey={o => o.id} storageKey="lab-orders" exportName="lab_orders" onRowClick={onOpen}
      columns={[
        { key: 'orderNo', label: 'Order', render: o => <><b className="mono">{o.orderNo}</b>{o.priority === 'STAT' && <span className="badge bad" style={{ marginLeft: 6 }}>STAT</span>}</> },
        { key: 'orderedAt', label: 'Ordered', type: 'date', render: o => <span className="small">{fmtDate(o.orderedAt)} {fmtTime(o.orderedAt)}</span> },
        { key: 'patientName', label: 'Patient', render: o => <><b>{o.patientName}</b><div className="small muted">{o.uhid}</div></> },
        { key: 'doctorName', label: 'Referred by', type: 'enum', value: o => o.doctorName ?? 'Self' },
        { key: 'tests', label: 'Tests', value: o => o.items.map(i => i.code).join(', '), render: o => <span className="small">{o.items.map(i => i.code).join(', ')}</span> },
        { key: 'priority', label: 'Priority', type: 'enum', hidden: true },
        { key: 'abnormal', label: 'Abnormal', type: 'enum', value: o => o.items.some(i => i.flag === 'HIGH' || i.flag === 'LOW') ? 'Yes' : 'No', render: o => o.items.some(i => i.flag === 'HIGH' || i.flag === 'LOW') ? <span className="badge bad">Abnormal</span> : <span className="muted small">—</span> },
        { key: 'tat', label: 'TAT (h)', type: 'number', value: tat },
        { key: 'billed', label: 'Billing', type: 'enum', value: o => o.invoiceId ? 'Billed' : 'Unbilled', render: o => <span className={'badge ' + (o.invoiceId ? 'ok' : '')}>{o.invoiceId ? 'billed' : 'unbilled'}</span> },
        { key: 'status', label: 'Status', type: 'enum', render: o => <Status s={o.status} /> },
        { key: 'label', label: '', filterable: false, value: () => '', render: o => <button className="icon-btn" title="Print sample label" onClick={e => { e.stopPropagation(); print.label(cfg, o) }}><BarcodeIcon size={15} /></button> },
      ]} />
  )
}
