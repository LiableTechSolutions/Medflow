import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Clock, FlaskConical, Plus, Printer, Receipt, Siren, Timer } from 'lucide-react'
import { api, Doctor, LabOrder, LabPackage, LabTest, Patient, Row } from '../api'
import { WhatsAppButton } from '../app/whatsapp'
import { useApp } from '../app/context'
import { Empty, fmtDate, fmtTime, Modal, money, PageHead, PatientPicker, Stat, Status } from '../app/ui'
import { print } from '../app/printDocs'
import { DataTable } from '../app/DataTable'
import { HomeCollections, LabOrdersList, Packages } from './LabOps'

const COLS = [['ORDERED', 'Ordered'], ['COLLECTED', 'Sample collected'], ['RESULTED', 'Resulted'], ['VERIFIED', 'Verified & released']]
const NEXT: Record<string, string> = { ORDERED: 'COLLECTED', RESULTED: 'VERIFIED' }

function elapsed(o: LabOrder) {
  const end = o.resultedAt ? new Date(o.resultedAt) : new Date()
  const mins = Math.max(0, Math.round((end.getTime() - new Date(o.orderedAt).getTime()) / 60000))
  const allowed = Math.max(...o.items.map(i => i.tatHours), 1) * 60
  return { label: mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`, late: mins > allowed, done: !!o.resultedAt }
}

/** Lab technician home: workload by stage, TAT, abnormal results. Also the Laboratory "Overview" tab. */
export function LabOverview({ go }: { go?: (tab: string) => void }) {
  const { t } = useApp()
  const [d, setD] = useState<Row | null>(null)
  useEffect(() => { api.labDashboard().then(setD) }, [])
  if (!d) return null
  const stages = d.stages as Record<string, number>
  const abnormal = d.abnormal as Row[]
  const breaches = d.tatBreaches as Row[]
  const stageData = COLS.map(([k, l]) => ({ label: l, value: stages[k] ?? 0 }))
  return (
    <div className="stack">
      <div className="grid g4">
        <Stat icon={<FlaskConical size={20} />} label={t('lab.ordersToday')} value={String(d.ordersToday)} sub={`${money(Number(d.revenue30d))} test value in 30 days`} />
        <Stat icon={<Clock size={20} />} label={t('lab.pendingResults')} value={(stages.ORDERED ?? 0) + (stages.COLLECTED ?? 0)} sub={`${stages.ORDERED ?? 0} to collect · ${stages.COLLECTED ?? 0} to run`} tone="#b45309" />
        <Stat icon={<Timer size={20} />} label={t('lab.avgTat')} value={d.avgTatHours === null ? '—' : `${d.avgTatHours} h`} sub={`${breaches.length} orders past TAT`} tone="#1d4ed8" />
        <Stat icon={<Siren size={20} />} label={t('lab.statPending')} value={String(d.stat)} sub={`${abnormal.length} recent abnormal values`} tone="#b91c1c" />
      </div>
      <div className="split">
        <div className="card">
          <div className="card-head"><h3>Workload by stage (30 days)</h3>{go && <button className="btn sm" onClick={() => go('worklist')}>Open worklist</button>}</div>
          <div style={{ height: 220, padding: '8px 12px' }}>
            <ResponsiveContainer>
              <BarChart data={stageData} layout="vertical" margin={{ left: 20 }}>
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis type="category" dataKey="label" width={140} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <Tooltip cursor={{ fill: 'var(--surface-2)' }} />
                <Bar dataKey="value" name="Orders" fill="var(--primary)" radius={[0, 6, 6, 0]} barSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Tests by department</h3></div>
          <table className="tbl"><tbody>{(d.byCategory as Row[]).map((x, i) => <tr key={i}><td>{String(x.label)}</td><td className="right mono">{String(x.n)}</td></tr>)}</tbody></table>
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="card-head"><h3><AlertTriangle size={15} style={{ verticalAlign: -2 }} /> {t('lab.abnormal')}</h3></div>
          <table className="tbl"><tbody>{abnormal.map((x, i) => (
            <tr key={i}><td><b>{String(x.patient)}</b><div className="small muted">{String(x.order_no)} · {String(x.test)}</div></td>
              <td className="right mono bold" style={{ color: x.flag === 'HIGH' ? 'var(--bad)' : 'var(--warn)' }}>{String(x.result)} {String(x.unit ?? '')}</td><td><Status s={String(x.flag)} /></td></tr>
          ))}</tbody></table>
          {abnormal.length === 0 && <Empty text="No abnormal results." />}
        </div>
        <div className="card">
          <div className="card-head"><h3><Timer size={15} style={{ verticalAlign: -2 }} /> Past turnaround time</h3></div>
          <table className="tbl"><tbody>{breaches.map((x, i) => (
            <tr key={i}><td><b>{String(x.orderNo)}</b><div className="small muted">{String(x.patient)}</div></td><td><Status s={String(x.status)} /></td>
              <td className="right"><span className="badge bad">{String(x.hours)}h / {String(x.allowed)}h</span></td></tr>
          ))}</tbody></table>
          {breaches.length === 0 && <Empty text="All open orders are within TAT." />}
        </div>
      </div>
    </div>
  )
}

function NewOrder({ patientId, onClose, onSaved }: { patientId?: number; onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp()
  const [p, setP] = useState<Patient | null>(null)
  const [tests, setTests] = useState<LabTest[]>([])
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [doc, setDoc] = useState<number | null>(null)
  const [sel, setSel] = useState<number[]>([])
  const [pkgs, setPkgs] = useState<LabPackage[]>([])
  const [selPkg, setSelPkg] = useState<number[]>([])
  const [priority, setPriority] = useState('ROUTINE')
  useEffect(() => {
    api.labTests().then(l => setTests(l.filter(x => x.active))); api.labPackages().then(l => setPkgs(l.filter(x => x.active)))
    api.doctors().then(setDoctors); if (patientId) api.patient(patientId).then(setP)
  }, [patientId])
  const total = tests.filter(t => sel.includes(t.id)).reduce((s, t) => s + Number(t.price), 0)
    + pkgs.filter(x => selPkg.includes(x.id!)).reduce((s, x) => s + Number(x.price), 0)
  const cats = [...new Set(tests.map(t => t.category))]
  const save = async () => {
    if (!p || (!sel.length && !selPkg.length)) return toast('Choose a patient and at least one test or package', true)
    const o = await api.createLabOrder(p.id, doc, sel, priority, selPkg); toast(`Order ${o.orderNo} created`); onSaved()
  }
  return (
    <Modal title="New lab order" wide onClose={onClose}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>{selPkg.length ? `${selPkg.length} package(s) + ` : ''}{sel.length} tests · <b>{money(total)}</b></span><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Create order</button></>}>
      <div className="stack">
        <PatientPicker value={p} onChange={setP} />
        <div className="form-grid">
          <label className="field">Referring doctor<select value={doc ?? ''} onChange={e => setDoc(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Self / walk-in</option>{doctors.map(d => <option key={d.id} value={d.id}>{d.fullName}</option>)}</select></label>
          <label className="field">Priority<div className="seg">{['ROUTINE', 'STAT'].map(x => <button key={x} className={priority === x ? 'active' : ''} onClick={() => setPriority(x)}>{x === 'STAT' ? 'STAT (urgent)' : 'Routine'}</button>)}</div></label>
        </div>
        {pkgs.length > 0 && <div><div className="small bold muted" style={{ marginBottom: 6 }}>Packages</div>
          <div className="grid g2">{pkgs.map(x => (
            <label key={x.id} className="card card-pad row" style={{ cursor: 'pointer', padding: 12, outline: selPkg.includes(x.id!) ? '2px solid var(--primary)' : 'none' }}>
              <input type="checkbox" checked={selPkg.includes(x.id!)} onChange={e => setSelPkg(e.target.checked ? [...selPkg, x.id!] : selPkg.filter(y => y !== x.id))} />
              <div style={{ flex: 1 }}><b>📦 {x.name}</b><div className="small muted">{x.testIds.length} tests · {x.description}</div></div>
              <span className="mono">{money(x.price)}</span>
            </label>))}</div></div>}
        {cats.map(c => (
          <div key={c}><div className="small bold muted" style={{ marginBottom: 6 }}>{c}</div>
            <div className="grid g2">{tests.filter(t => t.category === c).map(t => (
              <label key={t.id} className="card card-pad row" style={{ cursor: 'pointer', padding: 12, outline: sel.includes(t.id) ? '2px solid var(--primary)' : 'none' }}>
                <input type="checkbox" checked={sel.includes(t.id)} onChange={e => setSel(e.target.checked ? [...sel, t.id] : sel.filter(x => x !== t.id))} />
                <div style={{ flex: 1 }}><b>{t.name}</b><div className="small muted">{t.code} · {t.sample} · TAT {t.tatHours}h</div></div>
                <span className="mono">{money(t.price)}</span>
              </label>))}</div></div>
        ))}
      </div>
    </Modal>
  )
}

function ResultEntry({ order, onClose, onSaved }: { order: LabOrder; onClose: () => void; onSaved: () => void }) {
  const { toast, cfg, can } = useApp()
  const [o, setO] = useState(order)
  const [vals, setVals] = useState<Record<number, string>>(Object.fromEntries(order.items.map(i => [i.id, i.result ?? ''])))
  const readOnly = o.status === 'VERIFIED' || !can('LAB', 'edit')
  const save = async () => {
    const r = await api.labResults(o.id, o.items.map(i => ({ itemId: i.id, result: vals[i.id] ?? '' })))
    setO(r); toast('Results saved and flagged'); onSaved()
  }
  const bill = async () => { try { setO(await api.billLabOrder(o.id)); toast('Invoice created in Billing'); onSaved() } catch (e) { toast((e as Error).message, true) } }
  const flag = (v: string, lo?: number, hi?: number) => {
    const n = Number(v); if (!v || isNaN(n)) return undefined
    return lo !== undefined && lo !== null && n < lo ? 'LOW' : hi !== undefined && hi !== null && n > hi ? 'HIGH' : 'NORMAL'
  }
  return (
    <Modal title={`${o.orderNo} · ${o.patientName}`} wide onClose={onClose}
      footer={<>
        {!o.invoiceId && can('LAB', 'edit') && <button className="btn secondary" onClick={bill} style={{ marginRight: 'auto' }}><Receipt size={16} /> Bill this order</button>}
        {o.invoiceId && <span className="badge ok" style={{ marginRight: 'auto' }}>Billed</span>}
        <WhatsAppButton patientId={o.patientId} context="lab" vars={{ name: o.patientName, uhid: o.uhid, orderNo: o.orderNo, tests: o.items.map(i => i.name).join(', ') }} />
        <button className="btn secondary" onClick={() => print.label(cfg, o)}>Sample label</button>
        <button className="btn secondary" onClick={() => print.lab(cfg, { ...o, items: o.items.map(i => ({ ...i, result: vals[i.id] || i.result, flag: flag(vals[i.id] ?? '', i.refLow, i.refHigh) ?? i.flag })) })}><Printer size={16} /> Print report</button>
        {!readOnly && <button className="btn" onClick={save}>Save results</button>}</>}>
      <div className="stack">
        <div className="row small muted">
          <span>{o.uhid}</span><span>·</span><span>Ref: {o.doctorName ?? 'Self'}</span><span>·</span><span>Ordered {fmtDate(o.orderedAt)} {fmtTime(o.orderedAt)}</span>
          {o.collectedAt && <><span>·</span><span>Collected {fmtTime(o.collectedAt)}</span></>}
          <span className="spacer" />{o.priority === 'STAT' && <span className="badge bad">STAT</span>}<Status s={o.status} />
        </div>
        <table className="tbl">
          <thead><tr><th>Test</th><th>Result</th><th>Unit</th><th>Reference</th><th>Flag</th></tr></thead>
          <tbody>{o.items.map(i => {
            const f = flag(vals[i.id] ?? '', i.refLow, i.refHigh)
            return (
              <tr key={i.id}>
                <td><b>{i.name}</b><div className="small muted">{i.code}</div></td>
                <td><input disabled={readOnly} style={{ width: 110, fontWeight: 600, color: f === 'HIGH' ? 'var(--bad)' : f === 'LOW' ? 'var(--warn)' : undefined }}
                  value={vals[i.id] ?? ''} onChange={e => setVals({ ...vals, [i.id]: e.target.value })} /></td>
                <td className="muted">{i.unit}</td><td className="muted mono">{i.refLow} – {i.refHigh}</td><td><Status s={f} /></td>
              </tr>)
          })}</tbody>
        </table>
      </div>
    </Modal>
  )
}

function Worklist({ patientId }: { patientId?: number }) {
  const { toast, can } = useApp()
  const [orders, setOrders] = useState<LabOrder[]>([])
  const [creating, setCreating] = useState(!!patientId)
  const [open, setOpen] = useState<LabOrder | null>(null)
  const [view, setView] = useState<'board' | 'list'>('board')
  const [, setParams] = useSearchParams()
  const load = () => api.labOrders().then(setOrders)
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [])
  const advance = async (o: LabOrder) => { await api.labStatus(o.id, NEXT[o.status]); toast(`${o.orderNo} → ${NEXT[o.status].toLowerCase()}`); load() }
  const editable = can('LAB', 'edit')
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="seg"><button className={view === 'board' ? 'active' : ''} onClick={() => setView('board')}>Board</button><button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}>List &amp; filters</button></div>
        <span className="spacer" />{editable && <button className="btn" onClick={() => setCreating(true)}><Plus size={16} /> New order</button>}</div>
      {view === 'list' ? <LabOrdersList orders={orders} onOpen={setOpen} /> : <div className="kanban">
        {COLS.map(([k, l]) => {
          const col = orders.filter(o => o.status === k).sort((a, b) => (a.priority === 'STAT' ? -1 : 0) - (b.priority === 'STAT' ? -1 : 0))
          return (
            <div className="kan-col" key={k}>
              <h4>{l}<span>{col.length}</span></h4>
              {col.map(o => {
                const e = elapsed(o)
                return (
                  <div className="kan-card" key={o.id} onClick={() => setOpen(o)} style={o.priority === 'STAT' ? { borderLeft: '3px solid var(--bad)' } : undefined}>
                    <div className="row"><b className="mono">{o.orderNo}</b>{o.priority === 'STAT' && <span className="badge bad">STAT</span>}<span className="spacer" />
                      <span className={'badge ' + (e.late && !e.done ? 'bad' : '')} title="Time since order"><Timer size={11} />{e.label}</span></div>
                    <div className="bold" style={{ marginTop: 6 }}>{o.patientName}</div>
                    <div className="small muted">{o.items.map(i => i.code).join(', ')}</div>
                    <div className="row" style={{ marginTop: 6, gap: 6 }}>
                      {o.items.some(i => i.flag === 'HIGH' || i.flag === 'LOW') && <span className="badge bad">Abnormal</span>}
                      {o.invoiceId ? <span className="badge ok">Billed</span> : <span className="badge">Unbilled</span>}
                    </div>
                    {editable && NEXT[o.status] && <button className="btn sm secondary" style={{ marginTop: 10, width: '100%', justifyContent: 'center' }}
                      onClick={ev => { ev.stopPropagation(); advance(o) }}>{o.status === 'ORDERED' ? 'Mark sample collected' : 'Verify & release'}</button>}
                    {editable && o.status === 'COLLECTED' && <button className="btn sm" style={{ marginTop: 10, width: '100%', justifyContent: 'center' }}><FlaskConical size={13} /> Enter results</button>}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>}
      {creating && <NewOrder patientId={patientId} onClose={() => { setCreating(false); setParams({ tab: 'worklist' }) }} onSaved={() => { setCreating(false); setParams({ tab: 'worklist' }); load() }} />}
      {open && <ResultEntry order={open} onClose={() => setOpen(null)} onSaved={load} />}
    </>
  )
}

function Catalog() {
  const { toast, can } = useApp()
  const [list, setList] = useState<LabTest[]>([])
  const [edit, setEdit] = useState<Partial<LabTest> | null>(null)
  useEffect(() => { api.labTests().then(setList) }, [])
  const save = async () => {
    if (!edit?.code?.trim() || !edit.name?.trim()) return toast('Code and name are required', true)
    try { setList(await api.saveLabTest(edit)); setEdit(null); toast('Test saved') } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <>
      <DataTable rows={list} rowKey={t => t.id} storageKey="lab-catalog" exportName="lab_tests" title="Test catalog" onRowClick={t => can('LAB', 'edit') && setEdit(t)}
        actions={can('LAB', 'edit') && <button className="btn sm" onClick={() => setEdit({ category: 'Biochemistry', sample: 'Blood', tatHours: 24, price: 0, active: true })}><Plus size={14} /> Add test</button>}
        columns={[
          { key: 'code', label: 'Code', render: t => <span className="mono small">{t.code}</span> },
          { key: 'name', label: 'Test', render: t => <b>{t.name}</b> },
          { key: 'category', label: 'Department', type: 'enum', render: t => <span className="badge">{t.category}</span> },
          { key: 'sample', label: 'Sample', type: 'enum' },
          { key: 'range', label: 'Reference range', value: t => `${t.refLow ?? ''} – ${t.refHigh ?? ''} ${t.unit ?? ''}`, render: t => <span className="mono small">{t.refLow ?? ''} – {t.refHigh ?? ''} {t.unit}</span> },
          { key: 'tatHours', label: 'TAT (h)', type: 'number' },
          { key: 'price', label: 'Price', type: 'money' },
          { key: 'active', label: 'Status', type: 'enum', value: t => t.active ? 'Active' : 'Inactive', render: t => <span className={'badge ' + (t.active ? 'ok' : '')}>{t.active ? 'Active' : 'Inactive'}</span> },
        ]} />
      {edit && (
        <Modal title={edit.id ? 'Edit test' : 'Add test'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field">Code<input value={edit.code ?? ''} onChange={e => setEdit({ ...edit, code: e.target.value })} /></label>
            <label className="field">Department<select value={edit.category} onChange={e => setEdit({ ...edit, category: e.target.value })}>{['Haematology', 'Biochemistry', 'Endocrinology', 'Immunology', 'Microbiology', 'Pathology', 'Serology'].map(c => <option key={c}>{c}</option>)}</select></label>
            <label className="field full">Name<input value={edit.name ?? ''} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Sample<select value={edit.sample} onChange={e => setEdit({ ...edit, sample: e.target.value })}>{['Blood', 'Serum', 'Urine', 'Stool', 'Swab', 'Sputum'].map(c => <option key={c}>{c}</option>)}</select></label>
            <label className="field">Unit<input value={edit.unit ?? ''} onChange={e => setEdit({ ...edit, unit: e.target.value })} /></label>
            <label className="field">Reference low<input type="number" value={edit.refLow ?? ''} onChange={e => setEdit({ ...edit, refLow: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
            <label className="field">Reference high<input type="number" value={edit.refHigh ?? ''} onChange={e => setEdit({ ...edit, refHigh: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
            <label className="field">Turnaround (hours)<input type="number" value={edit.tatHours ?? 24} onChange={e => setEdit({ ...edit, tatHours: Number(e.target.value) })} /></label>
            <label className="field">Price (₹)<input type="number" value={edit.price ?? 0} onChange={e => setEdit({ ...edit, price: Number(e.target.value) })} /></label>
            {edit.id && <label className="row"><input type="checkbox" checked={!!edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} /> Active (orderable)</label>}
          </div>
        </Modal>
      )}
    </>
  )
}

export default function Lab() {
  const { t } = useApp()
  const [params, setParams] = useSearchParams()
  const patient = params.get('patient')
  const tab = patient ? 'worklist' : params.get('tab') ?? 'overview'
  const go = (k: string) => setParams({ tab: k })
  return (
    <>
      <PageHead title={t('page.lab')} sub="Sample-to-report workflow with TAT tracking and automatic range flagging" />
      <div className="tabs">{[['overview', t('lab.overview')], ['worklist', t('lab.worklist')], ['bookings', 'Home collection'], ['packages', 'Packages'], ['catalog', t('lab.catalog')]].map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => go(k)}>{l}</button>)}</div>
      {tab === 'overview' && <LabOverview go={go} />}
      {tab === 'worklist' && <Worklist patientId={patient ? Number(patient) : undefined} />}
      {tab === 'bookings' && <HomeCollections />}
      {tab === 'packages' && <Packages />}
      {tab === 'catalog' && <Catalog />}
    </>
  )
}
