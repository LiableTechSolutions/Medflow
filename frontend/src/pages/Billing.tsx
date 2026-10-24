import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CreditCard, Plus, Printer, Trash2, Wallet } from 'lucide-react'
import { api, Invoice, InvoiceDetail, InvoiceItem, Patient, Service } from '../api'
import { useApp, useT } from '../app/context'
import { Empty, fmtDate, Modal, money, PageHead, PatientPicker, Stat, Status } from '../app/ui'
import { print } from '../app/printDocs'
import { DataTable } from '../app/DataTable'
import { WhatsAppButton } from '../app/whatsapp'
import { Attachments, BillActions } from '../app/extras'

const METHODS = ['CASH', 'UPI', 'CARD', 'INSURANCE', 'BANK']

function NewInvoice({ patientId, onClose, onSaved }: { patientId?: number; onClose: () => void; onSaved: (d: InvoiceDetail) => void }) {
  const { toast } = useApp()
  const [p, setP] = useState<Patient | null>(null)
  const [services, setServices] = useState<Service[]>([])
  const [items, setItems] = useState<InvoiceItem[]>([])
  const [discount, setDiscount] = useState(0)
  const [payNow, setPayNow] = useState<number | ''>('')
  const [method, setMethod] = useState('UPI')
  useEffect(() => {
    api.services().then(setServices)
    if (patientId) api.patient(patientId).then(setP)
  }, [patientId])
  const add = (s: Service) => setItems([...items, { description: s.name, qty: 1, unitPrice: Number(s.price), taxPct: Number(s.taxPct) }])
  const sub = items.reduce((s, i) => s + i.qty * i.unitPrice, 0)
  const tax = items.reduce((s, i) => s + i.qty * i.unitPrice * i.taxPct / 100, 0)
  const total = Math.max(0, sub - discount) + tax
  const save = async () => {
    if (!p || !items.length) return toast('Choose a patient and add items', true)
    try {
      const d = await api.createInvoice({ patientId: p.id, items, discount, payNow: payNow === '' ? 0 : Number(payNow), method })
      toast(`Invoice ${d.invoice.invoiceNo} created`); onSaved(d)
    } catch (e) { toast((e as Error).message, true) }
  }
  const cats = [...new Set(services.map(s => s.category))]
  return (
    <Modal title="New invoice" wide onClose={onClose}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>Total <b style={{ color: 'var(--text)', fontSize: 18 }}>{money(total)}</b></span><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={save}>Create invoice</button></>}>
      <div className="stack">
        <PatientPicker value={p} onChange={setP} />
        <div>
          <div className="small bold muted" style={{ marginBottom: 8 }}>Add from price list</div>
          {cats.map(c => (
            <div key={c} className="row" style={{ gap: 6, marginBottom: 6 }}>
              <span className="small muted" style={{ width: 90 }}>{c}</span>
              {services.filter(s => s.category === c).map(s => <button key={s.id} className="btn secondary sm" onClick={() => add(s)}><Plus size={12} />{s.name} · {money(s.price)}</button>)}
            </div>
          ))}
          <button className="btn ghost sm" onClick={() => setItems([...items, { description: '', qty: 1, unitPrice: 0, taxPct: 0 }])}><Plus size={12} /> Custom line</button>
        </div>
        {items.length > 0 && (
          <table className="tbl">
            <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Tax %</th><th className="right">Amount</th><th /></tr></thead>
            <tbody>{items.map((it, i) => {
              const set = (patch: Partial<InvoiceItem>) => setItems(items.map((x, j) => j === i ? { ...x, ...patch } : x))
              return (
                <tr key={i}>
                  <td><input style={{ width: '100%' }} value={it.description} onChange={e => set({ description: e.target.value })} /></td>
                  <td><input type="number" min={1} style={{ width: 60 }} value={it.qty} onChange={e => set({ qty: Math.max(1, Number(e.target.value)) })} /></td>
                  <td><input type="number" style={{ width: 90 }} value={it.unitPrice} onChange={e => set({ unitPrice: Number(e.target.value) })} /></td>
                  <td><input type="number" style={{ width: 60 }} value={it.taxPct} onChange={e => set({ taxPct: Number(e.target.value) })} /></td>
                  <td className="right mono">{money(it.qty * it.unitPrice)}</td>
                  <td><button className="icon-btn" onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 size={15} /></button></td>
                </tr>)
            })}</tbody>
          </table>
        )}
        <div className="form-grid">
          <label className="field">Discount (₹)<input type="number" value={discount} onChange={e => setDiscount(Number(e.target.value))} /></label>
          <div className="card card-pad small"><div className="row"><span>Subtotal</span><span className="spacer" /><span className="mono">{money(sub)}</span></div>
            <div className="row"><span>Discount</span><span className="spacer" /><span className="mono">− {money(discount)}</span></div>
            <div className="row"><span>Tax</span><span className="spacer" /><span className="mono">{money(tax)}</span></div>
            <div className="row bold"><span>Total</span><span className="spacer" /><span className="mono">{money(total)}</span></div></div>
          <label className="field">Collect now (₹)<input type="number" placeholder={String(total)} value={payNow} onChange={e => setPayNow(e.target.value === '' ? '' : Number(e.target.value))} /></label>
          <label className="field">Payment method<select value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
        </div>
      </div>
    </Modal>
  )
}

function InvoiceView({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { toast, cfg } = useApp()
  const [d, setD] = useState<InvoiceDetail | null>(null)
  const [amt, setAmt] = useState<number | ''>('')
  const [method, setMethod] = useState('CASH')
  useEffect(() => { api.invoice(id).then(setD) }, [id])
  if (!d) return null
  const due = d.invoice.total - d.invoice.paid
  const pay = async () => {
    try { setD(await api.pay(id, amt === '' ? due : Number(amt), method)); setAmt(''); toast('Payment recorded'); onChanged() } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title={`Invoice ${d.invoice.invoiceNo}`} wide onClose={onClose}
      footer={<><span style={{ marginRight: 'auto' }}><WhatsAppButton patientId={d.invoice.patientId} context="invoice"
        attachPdf={{ path: `/pdf/invoice/${d.invoice.id}`, fileName: `${d.invoice.invoiceNo}.pdf` }}
        vars={{ name: d.invoice.patientName, uhid: d.invoice.uhid, invoiceNo: d.invoice.invoiceNo, amount: money(d.invoice.total), paid: money(d.invoice.paid), balance: money(due) }} /></span>
        <BillActions kind="INVOICE" id={d.invoice.id} number={d.invoice.invoiceNo} total={d.invoice.total} due={due} name={d.invoice.patientName} />
        <button className="btn secondary" onClick={() => print.invoice(cfg, d)}><Printer size={16} /> Print</button><button className="btn" onClick={onClose}>Done</button></>}>
      <div className="stack">
        <div className="row"><div><b style={{ fontSize: 16 }}>{cfg['brand.name']}</b><div className="small muted">{cfg['brand.address']}</div></div><span className="spacer" />
          <div className="right"><Status s={d.invoice.status} /><div className="small muted" style={{ marginTop: 4 }}>{fmtDate(d.invoice.invoiceDate)}</div></div></div>
        <div><span className="muted">Billed to:</span> <b>{d.invoice.patientName}</b> ({d.invoice.uhid})</div>
        <table className="tbl">
          <thead><tr><th>Item</th><th>Qty</th><th className="right">Rate</th><th className="right">Amount</th></tr></thead>
          <tbody>{d.items.map(i => <tr key={i.id}><td>{i.description}</td><td>{i.qty}</td><td className="right mono">{money(i.unitPrice)}</td><td className="right mono">{money(i.amount)}</td></tr>)}</tbody>
        </table>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            <div className="small bold muted" style={{ marginBottom: 6 }}>Payments</div>
            {d.payments.length ? d.payments.map(p => <div key={p.id} className="row small"><span className="badge">{p.method}</span>{money(p.amount)}<span className="muted">{fmtDate(p.paidAt)}</span></div>) : <span className="small muted">None yet</span>}
          </div>
          <div className="card card-pad small" style={{ minWidth: 240 }}>
            <div className="row"><span>Subtotal</span><span className="spacer" />{money(d.invoice.subtotal)}</div>
            <div className="row"><span>Discount</span><span className="spacer" />− {money(d.invoice.discount)}</div>
            <div className="row"><span>Tax</span><span className="spacer" />{money(d.invoice.tax)}</div>
            <div className="row bold"><span>Total</span><span className="spacer" />{money(d.invoice.total)}</div>
            <div className="row"><span>Paid</span><span className="spacer" />{money(d.invoice.paid)}</div>
            <div className="row bold" style={{ color: due > 0 ? 'var(--bad)' : 'var(--ok)' }}><span>Balance</span><span className="spacer" />{money(due)}</div>
          </div>
        </div>
        {due > 0 && (
          <div className="row card card-pad">
            <CreditCard size={18} className="muted" />
            <input type="number" placeholder={`Amount (due ${due})`} value={amt} onChange={e => setAmt(e.target.value === '' ? '' : Number(e.target.value))} />
            <select value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(m => <option key={m}>{m}</option>)}</select>
            <button className="btn" onClick={pay}>Record payment</button>
          </div>
        )}
        <Attachments entity="invoice" entityId={d.invoice.id} title="Files (insurance papers, receipts)" />
      </div>
    </Modal>
  )
}

export default function Billing() {
  const [params, setParams] = useSearchParams()
  const [list, setList] = useState<Invoice[]>([])
  const [filter, setFilter] = useState('')
  const [creating, setCreating] = useState(!!params.get('patient'))
  const [view, setView] = useState<number | null>(params.get('invoice') ? Number(params.get('invoice')) : null)
  const load = () => api.invoices(filter || undefined).then(setList)
  useEffect(() => { load() }, [filter])
  const billed = list.reduce((s, i) => s + Number(i.total), 0)
  const collected = list.reduce((s, i) => s + Number(i.paid), 0)

  return (
    <>
      <PageHead title={useT()('page.billing')} sub="Invoices, collections and dues">
        <button className="btn" onClick={() => setCreating(true)}><Plus size={16} /> New invoice</button>
      </PageHead>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Stat icon={<Wallet size={20} />} label="Billed" value={money(billed)} sub={`${list.length} invoices`} />
        <Stat icon={<CreditCard size={20} />} label="Collected" value={money(collected)} tone="#15803d" />
        <Stat icon={<Wallet size={20} />} label="Outstanding" value={money(billed - collected)} tone="#b91c1c" />
      </div>
      <DataTable rows={list} rowKey={i => i.id} storageKey="invoices" exportName="invoices" onRowClick={i => setView(i.id)}
        toolbar={<div className="seg">{[['', 'All'], ['UNPAID', 'Unpaid'], ['PARTIAL', 'Partial'], ['PAID', 'Paid']].map(([k, l]) =>
          <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{l}</button>)}</div>}
        columns={[
          { key: 'invoiceNo', label: 'Invoice', render: i => <b className="mono">{i.invoiceNo}</b> },
          { key: 'invoiceDate', label: 'Date', type: 'date' },
          { key: 'patientName', label: 'Patient', render: i => <><b>{i.patientName}</b><div className="small muted">{i.uhid}</div></> },
          { key: 'uhid', label: 'UHID', hidden: true },
          { key: 'subtotal', label: 'Subtotal', type: 'money', hidden: true },
          { key: 'discount', label: 'Discount', type: 'money', hidden: true },
          { key: 'tax', label: 'Tax', type: 'money', hidden: true },
          { key: 'total', label: 'Total', type: 'money' },
          { key: 'paid', label: 'Paid', type: 'money' },
          { key: 'balance', label: 'Balance', type: 'money', value: i => i.total - i.paid, render: i => <span style={{ color: i.total - i.paid > 0 ? 'var(--bad)' : undefined }}>{money(i.total - i.paid)}</span> },
          { key: 'status', label: 'Status', type: 'enum', render: i => <Status s={i.status} /> },
        ]} />
      {creating && <NewInvoice patientId={params.get('patient') ? Number(params.get('patient')) : undefined} onClose={() => { setCreating(false); setParams({}) }}
        onSaved={d => { setCreating(false); setParams({}); load(); setView(d.invoice.id) }} />}
      {view !== null && <InvoiceView id={view} onClose={() => { setView(null); setParams({}) }} onChanged={load} />}
    </>
  )
}
